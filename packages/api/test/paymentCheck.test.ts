import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { checkOpenPayments, fromPglite, ingestInvoiceCsv, migrate, razorpayGateway, signWebhook, upsertSeller, type Db } from "@rinmukti/db";
import { DEMO_SELLER, generateInvoices, invoicesToCsv } from "@rinmukti/seed";
import { createApp } from "../src";

const ASOF = "2026-12-17";
const KEY = "test-key-secret";
const HOOK = "test-webhook-secret";
const TOKEN = "tokpaycheck01";
const gateway = razorpayGateway({ keyId: "rzp_test_x", keySecret: KEY, webhookSecret: HOOK, publicBaseUrl: "http://test/" });

let db: Db;
let app: ReturnType<typeof createApp>;
/** What the pretend Razorpay holds, and what it was asked. */
let links: Array<{ id: string; amount: number; payments: unknown[] | null }>;
let created: Array<Record<string, unknown>>;
let reads: number;
let down: boolean;

beforeEach(async () => {
  links = []; created = []; reads = 0; down = false;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    if (down) throw new Error("network down");
    if (init.method === "POST") {
      const body = JSON.parse(String(init.body));
      created.push(body);
      const link = { id: `plink_${links.length + 1}`, amount: body.amount, payments: null };
      links.push(link);
      return Response.json({ id: link.id, short_url: `https://rzp.io/${link.id}` });
    }
    reads++;
    const link = links.find((l) => url.endsWith(`/${l.id}`));
    return link ? Response.json({ id: link.id, currency: "INR", payments: link.payments }) : Response.json({}, { status: 404 });
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  db = fromPglite(new PGlite());
  await migrate(db);
  const seller = await upsertSeller(db, DEMO_SELLER);
  await ingestInvoiceCsv(db, seller, "a.csv", invoicesToCsv(generateInvoices(12, 42, ASOF).rows), ASOF);
  await db.query("update buyers set preferred_language = 'en'");
  await db.query("update buyers set pay_token = $1 where id = (select buyer_id from invoices where status in ('open', 'part_paid') order by buyer_id limit 1)", [TOKEN]);
  app = createApp({ db, authSecret: new Uint8Array(32), gateway });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const n = async (from: string) => (await db.query<{ n: number }>(`select count(*)::int as n from ${from}`)).rows[0]!.n;
const startPaying = () => app.request(`/b/${TOKEN}/pay`, { method: "POST", body: new URLSearchParams({ all: "1" }) });
const payAtRazorpay = (status = "captured") => {
  links[0]!.payments = [{ payment_id: "pay_1", amount: String(links[0]!.amount), status, method: "upi", created_at: Math.floor(Date.now() / 1000) }];
};
const longAgo = () => db.query("update invoice_payment_links set updated_at = now() - interval '1 minute'");
const back = (over: Record<string, string> = {}) => {
  const v = { razorpay_payment_id: "pay_1", razorpay_payment_link_id: "plink_1", razorpay_payment_link_reference_id: "RMI1-a", razorpay_payment_link_status: "paid", ...over };
  const signature = signWebhook([v.razorpay_payment_link_id, v.razorpay_payment_link_reference_id, v.razorpay_payment_link_status, v.razorpay_payment_id].join("|"), KEY);
  return `/paid?${new URLSearchParams({ razorpay_signature: signature, ...v, ...over })}`;
};
const webhook = () => {
  const body = JSON.stringify({ event: "payment_link.paid", payload: {
    payment_link: { entity: { id: "plink_1" } }, payment: { entity: { id: "pay_1", amount: links[0]!.amount, currency: "INR", status: "captured" } } } });
  return app.request("/webhooks/razorpay", { method: "POST", body, headers: { "x-razorpay-signature": signWebhook(body, HOOK), "x-razorpay-event-id": "evt_1" } });
};

it("shows the receipt when the buyer comes back, without a webhook, and a late webhook posts nothing more", async () => {
  expect((await startPaying()).headers.get("location")).toBe("https://rzp.io/plink_1");
  expect(created[0]).toMatchObject({ callback_url: "http://test/paid", callback_method: "get" });
  expect(JSON.stringify(created[0])).not.toContain(TOKEN); // the buyer's page address stays with us
  payAtRazorpay();
  const res = await app.request(back());
  expect(res.status).toBe(303);
  expect(res.headers.get("cache-control")).toContain("no-store");
  expect(await (await app.request(res.headers.get("location")!)).text()).toContain("PAYMENT CONFIRMED");
  expect(await (await webhook()).json()).toEqual({ outcome: "duplicate_payment" });
  expect((await app.request(back())).headers.get("location")).toBe(res.headers.get("location"));
  expect(await n("invoice_gateway_payments")).toBe(1);
  expect(await n("audit_log where action = 'invoice_payment.confirmed'")).toBe(1);
});

it("finds the receipt when the webhook came first, without asking again", async () => {
  await startPaying();
  payAtRazorpay();
  expect(await (await webhook()).json()).toEqual({ outcome: "processed" });
  expect((await app.request(back())).status).toBe(303);
  expect(reads).toBe(0);
  expect(await n("invoice_gateway_payments")).toBe(1);
});

it("refuses a return address Razorpay did not sign, and never trusts the address alone", async () => {
  await startPaying();
  expect((await app.request(back({ razorpay_signature: "0".repeat(64) }))).status).toBe(404);
  expect((await app.request("/paid")).status).toBe(404);
  expect(reads).toBe(0);
  // Signed, but Razorpay holds no captured payment.
  payAtRazorpay("authorized");
  const res = await app.request(back());
  expect(res.status).toBe(200);
  expect(await res.text()).toContain("Payment not confirmed yet");
  expect(await n("invoice_gateway_payments")).toBe(0);
  payAtRazorpay();
  expect((await app.request(back())).status).toBe(303);
});

it("notices a payment when the buyer opens their page again, and asks at most once per 20 seconds", async () => {
  await startPaying();
  await longAgo();
  for (let i = 0; i < 3; i++) expect(await (await app.request(`/b/${TOKEN}`)).text()).toContain("Payment not confirmed yet");
  expect(reads).toBe(1);
  payAtRazorpay();
  await longAgo();
  expect(await (await app.request(`/b/${TOKEN}`)).text()).toContain("Nothing is due");
});

it("does not charge twice for a payment it had not heard about", async () => {
  await startPaying();
  payAtRazorpay();
  await longAgo();
  expect((await startPaying()).status).toBe(400);
  expect(created).toHaveLength(1);
  expect(await n("invoice_gateway_payments")).toBe(1);
});

it("records payments before a reminder run, and stops planning reminders for those bills", async () => {
  await startPaying();
  payAtRazorpay();
  await longAgo();
  await checkOpenPayments(db, gateway);
  expect(await n("invoice_gateway_payments")).toBe(1);
  expect(await n("invoice_reminders r join invoices i on i.id = r.invoice_id where i.status = 'paid' and r.status = 'planned'")).toBe(0);
});

it("still shows the page when Razorpay is down, and says so when a payment cannot be started", async () => {
  await startPaying();
  await longAgo();
  down = true;
  expect((await app.request(`/b/${TOKEN}`)).status).toBe(200);
  await db.query("update invoice_payment_links set status = 'cancelled'");
  const res = await startPaying();
  expect(res.status).toBe(400);
  expect(await res.text()).toContain("The payment page could not be opened. Nothing was charged.");
});
