import { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { DEMO_SELLER, generateInvoices, invoicesToCsv } from "@rinmukti/seed";
import {
  createInvoicePaymentLink,
  fromPglite,
  handleGatewayWebhook,
  ingestInvoiceCsv,
  migrate,
  mockGateway,
  signWebhook,
  upsertSeller,
  verifyAuditLog,
  type Db,
} from "../src";

// The gateway rules: only a signature-verified event confirms money; each event and each payment once.
const ASOF = "2026-12-17";
const data = generateInvoices(8, 42, ASOF);
const gateway = mockGateway({ publicBaseUrl: "http://test.local", webhookSecret: "s".repeat(64) });

let db: Db;
let providerLinkId: string;
let amountPaise: number;

beforeEach(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  const sellerId = await upsertSeller(db, DEMO_SELLER);
  await ingestInvoiceCsv(db, sellerId, "a.csv", invoicesToCsv(data.rows), ASOF);
  const b = await db.query<{ id: number }>(
    "select buyer_id as id from invoices where status in ('open', 'part_paid') group by buyer_id order by buyer_id limit 1",
  );
  await db.query("update buyers set pay_token = 'tokwebhooktest01' where id = $1", [b.rows[0]!.id]);
  const link = await createInvoicePaymentLink(db, gateway, "tokwebhooktest01", "all");
  providerLinkId = link.shortUrl.split("/").pop()!;
  amountPaise = link.amountPaise;
});

const n = async (table: string) => (await db.query<{ n: number }>(`select count(*)::int as n from ${table}`)).rows[0]!.n;

/** A Razorpay-shaped payment_link.paid event. */
function paidEvent(linkId: string, paymentId: string, amount: number, status = "captured") {
  return JSON.stringify({
    entity: "event", event: "payment_link.paid", contains: ["payment_link", "order", "payment"], created_at: 1797500000,
    payload: {
      payment_link: { entity: { id: linkId, amount, amount_paid: amount, status: "paid" } },
      payment: { entity: { id: paymentId, amount, currency: "INR", status, method: "upi", created_at: 1797500000 } },
    },
  });
}
const deliver = (body: string, eventId: string, secret = gateway.webhookSecret) =>
  handleGatewayWebhook(db, gateway, body, { signature: signWebhook(body, secret), eventId });

describe("gateway webhooks", () => {
  it("the same event delivered twice is processed once", async () => {
    const body = paidEvent(providerLinkId, "pay_1", amountPaise);
    expect((await deliver(body, "evt_1")).outcome).toBe("processed");
    expect((await deliver(body, "evt_1")).outcome).toBe("duplicate_event");
    expect(await n("invoice_gateway_payments")).toBe(1);
  });

  it("the same payment in a different event is not posted twice", async () => {
    const body = paidEvent(providerLinkId, "pay_1", amountPaise);
    await deliver(body, "evt_1");
    expect((await deliver(body, "evt_2")).outcome).toBe("duplicate_payment");
    expect(await n("invoice_gateway_payments")).toBe(1);
  });

  it("concurrent duplicate deliveries still post one payment", async () => {
    const body = paidEvent(providerLinkId, "pay_1", amountPaise);
    await Promise.all(["evt_1", "evt_2", "evt_1", "evt_3"].map((e) => deliver(body, e)));
    expect(await n("invoice_gateway_payments")).toBe(1);
  });

  it("rejects a forged event and changes nothing, without blocking the real event", async () => {
    const body = paidEvent(providerLinkId, "pay_x", amountPaise);
    expect(await deliver(body, "evt_forged", "attacker-secret")).toMatchObject({ httpStatus: 400, outcome: "rejected" });
    expect(await n("invoice_gateway_payments")).toBe(0);
    expect(await n("invoice_payments where source = 'gateway'")).toBe(0);
    expect((await deliver(body, "evt_forged")).outcome).toBe("processed");
  });

  it("ignores payments that are not captured, and unknown links", async () => {
    expect((await deliver(paidEvent(providerLinkId, "pay_a", amountPaise, "authorized"), "e1")).outcome).toBe("ignored");
    expect((await deliver(paidEvent("plink_unknown", "pay_b", amountPaise), "e2")).outcome).toBe("ignored");
    expect(await n("invoice_gateway_payments")).toBe(0);
  });

  it("every confirmed payment lands in the verified audit chain", async () => {
    await deliver(paidEvent(providerLinkId, "pay_1", amountPaise), "evt_1");
    const actions = (await db.query<{ action: string }>("select action from audit_log order by seq")).rows.map((r) => r.action);
    expect(actions).toContain("invoice_payment.confirmed");
    expect((await verifyAuditLog(db)).ok).toBe(true);
  });
});
