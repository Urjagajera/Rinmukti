import { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { generatePortfolio, toCsv } from "@rinmukti/seed";
import {
  createPaymentLink,
  fromPglite,
  getReceipt,
  handleGatewayWebhook,
  ingestCsv,
  migrate,
  mockGateway,
  PaymentError,
  requestContact,
  signWebhook,
  simulateMockPayment,
  verifyAuditLog,
  type Db,
} from "../src";

const portfolio = generatePortfolio(30, 5, "2026-12-28");
const gateway = mockGateway({ publicBaseUrl: "http://test.local", webhookSecret: "s".repeat(64) });

let db: Db;
let caseId: number;
let overduePaise: number;

beforeEach(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  await ingestCsv(db, "a.csv", toCsv(portfolio.snapshot));
  const c = await db.query<{ id: number; overdue: string }>(
    `select c.id, (la.overdue_amount * 100)::bigint::text as overdue from cases c join loan_accounts la on la.id = c.loan_account_id
      order by c.id limit 1`,
  );
  caseId = Number(c.rows[0]!.id);
  overduePaise = Number(c.rows[0]!.overdue);
});

const one = async <T>(sql: string, params?: unknown[]) => (await db.query<T>(sql, params)).rows[0]!;
const caseStatus = async () => (await one<{ s: string }>("select status::text as s from cases where id = $1", [caseId])).s;
const paymentCount = async () => (await one<{ n: number }>("select count(*)::int as n from payments")).n;

/** A Razorpay-shaped payment_link.paid event. */
function paidEvent(linkId: string, paymentId: string, amount: number, status = "captured") {
  return JSON.stringify({
    entity: "event", event: "payment_link.paid", contains: ["payment_link", "order", "payment"], created_at: 1798000000,
    payload: {
      payment_link: { entity: { id: linkId, amount, amount_paid: amount, status: "paid" } },
      payment: { entity: { id: paymentId, amount, currency: "INR", status, method: "upi", created_at: 1798000000 } },
    },
  });
}
const deliver = (body: string, eventId: string, secret = gateway.webhookSecret) =>
  handleGatewayWebhook(db, gateway, body, { signature: signWebhook(body, secret), eventId });

describe("payment links", () => {
  it("creates a link for the case", async () => {
    const l = await createPaymentLink(db, gateway, { caseId, amountPaise: overduePaise, actor: "agent:1" });
    expect(l).toMatchObject({ status: "created", amountPaise: overduePaise, provider: "mock" });
    expect(l.shortUrl).toMatch(/^http:\/\/test\.local\/pay\/mock\/plink_mock_/);
  });

  it("refuses amounts below ₹1 or above the total due", async () => {
    await expect(createPaymentLink(db, gateway, { caseId, amountPaise: 50, actor: "a" })).rejects.toThrow(PaymentError);
    await expect(createPaymentLink(db, gateway, { caseId, amountPaise: 10_000_000_000, actor: "a" })).rejects.toThrow(/more than the total due/);
  });

  it("marks the link cancelled if the gateway refuses it", async () => {
    const failing = { ...gateway, createLink: async () => { throw new Error("gateway down"); } };
    await expect(createPaymentLink(db, failing, { caseId, amountPaise: 10000, actor: "a" })).rejects.toThrow("gateway down");
    expect((await one<{ s: string }>("select status::text as s from payment_links")).s).toBe("cancelled");
  });
});

describe("gateway confirmation", () => {
  it("a confirmed full payment posts once, issues a receipt and marks the case paid", async () => {
    const l = await createPaymentLink(db, gateway, { caseId, amountPaise: overduePaise, actor: "agent:1" });
    const providerLinkId = l.shortUrl!.split("/").pop()!;
    expect(await caseStatus()).toBe("open");
    const { result } = await simulateMockPayment(db, gateway, providerLinkId);
    expect(result).toMatchObject({ httpStatus: 200, outcome: "processed", casePaid: true });
    expect(await caseStatus()).toBe("paid");
    const receipt = await getReceipt(db, result.receiptToken!);
    expect(receipt).toMatchObject({ amountPaise: overduePaise, method: "upi" });
    expect(receipt!.receiptNo).toMatch(/^RNM-\d{4}-\d{6}$/);
    expect(receipt!.loanAccountMasked).toMatch(/^••••\d{4}$/);
  });

  it("the same event delivered twice is processed once", async () => {
    const l = await createPaymentLink(db, gateway, { caseId, amountPaise: overduePaise, actor: "a" });
    const body = paidEvent(l.shortUrl!.split("/").pop()!, "pay_1", overduePaise);
    expect((await deliver(body, "evt_1")).outcome).toBe("processed");
    expect((await deliver(body, "evt_1")).outcome).toBe("duplicate_event");
    expect(await paymentCount()).toBe(1);
  });

  it("the same payment in a different event is not posted twice", async () => {
    const l = await createPaymentLink(db, gateway, { caseId, amountPaise: overduePaise, actor: "a" });
    const body = paidEvent(l.shortUrl!.split("/").pop()!, "pay_1", overduePaise);
    await deliver(body, "evt_1");
    const again = await deliver(body, "evt_2");
    expect(again.outcome).toBe("duplicate_payment");
    expect(await paymentCount()).toBe(1);
    expect((await one<{ n: number }>("select count(*)::int as n from receipts")).n).toBe(1);
  });

  it("concurrent duplicate deliveries still post one payment", async () => {
    const l = await createPaymentLink(db, gateway, { caseId, amountPaise: overduePaise, actor: "a" });
    const body = paidEvent(l.shortUrl!.split("/").pop()!, "pay_1", overduePaise);
    await Promise.all(["evt_1", "evt_2", "evt_1", "evt_3"].map((e) => deliver(body, e)));
    expect(await paymentCount()).toBe(1);
  });

  it("rejects a forged event and changes nothing", async () => {
    const l = await createPaymentLink(db, gateway, { caseId, amountPaise: overduePaise, actor: "a" });
    const body = paidEvent(l.shortUrl!.split("/").pop()!, "pay_x", overduePaise);
    const r = await deliver(body, "evt_forged", "attacker-secret");
    expect(r).toMatchObject({ httpStatus: 400, outcome: "rejected" });
    expect(await paymentCount()).toBe(0);
    expect(await caseStatus()).toBe("open");
    // A forged attempt must not block the real event that later uses the same id.
    expect((await deliver(body, "evt_forged")).outcome).toBe("processed");
  });

  it("ignores payments that are not captured, and unknown links", async () => {
    const l = await createPaymentLink(db, gateway, { caseId, amountPaise: overduePaise, actor: "a" });
    const id = l.shortUrl!.split("/").pop()!;
    expect((await deliver(paidEvent(id, "pay_a", overduePaise, "authorized"), "e1")).outcome).toBe("ignored");
    expect((await deliver(paidEvent("plink_unknown", "pay_b", overduePaise), "e2")).outcome).toBe("ignored");
    expect(await paymentCount()).toBe(0);
  });

  it("a part payment confirms the money but keeps the case open until the overdue is covered", async () => {
    const half = Math.floor(overduePaise / 2);
    const l1 = await createPaymentLink(db, gateway, { caseId, amountPaise: half, actor: "a" });
    const r1 = await simulateMockPayment(db, gateway, l1.shortUrl!.split("/").pop()!);
    expect(r1.result.casePaid).toBe(false);
    expect(await caseStatus()).toBe("open");
    const l2 = await createPaymentLink(db, gateway, { caseId, amountPaise: overduePaise - half, actor: "a" });
    const r2 = await simulateMockPayment(db, gateway, l2.shortUrl!.split("/").pop()!);
    expect(r2.result.casePaid).toBe(true);
    expect(await caseStatus()).toBe("paid");
  });

  it("once paid: no more contact, no new links, and intake leaves it alone", async () => {
    const l = await createPaymentLink(db, gateway, { caseId, amountPaise: overduePaise, actor: "a" });
    await simulateMockPayment(db, gateway, l.shortUrl!.split("/").pop()!);
    const call = await requestContact(db, caseId, { channel: "SMS", target: "BORROWER", at: new Date("2027-01-05T05:00:00Z") }, "s");
    expect(call.blockedBy).toEqual(["CASE_OPEN"]);
    await expect(createPaymentLink(db, gateway, { caseId, amountPaise: 10000, actor: "a" })).rejects.toThrow(/already paid/);
    const again = await ingestCsv(db, "a2.csv", toCsv(portfolio.snapshot));
    expect(again.skipped.map((s) => s.reason)).toContain("case already paid; not changed by intake");
    expect(await caseStatus()).toBe("paid");
  });

  it("every step lands in the verified audit chain", async () => {
    const l = await createPaymentLink(db, gateway, { caseId, amountPaise: overduePaise, actor: "a" });
    await simulateMockPayment(db, gateway, l.shortUrl!.split("/").pop()!);
    const actions = (await db.query<{ action: string }>("select action from audit_log order by seq")).rows.map((r) => r.action);
    expect(actions).toEqual(["intake.batch", "payment_link.created", "payment.confirmed"]);
    expect((await verifyAuditLog(db)).ok).toBe(true);
  });
});
