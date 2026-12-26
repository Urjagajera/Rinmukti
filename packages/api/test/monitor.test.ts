import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  checkOpenPayments, createInvoicePaymentLink, fromPglite, ingestInvoiceCsv, migrate, mockGateway, upsertSeller,
  type Db, type EmailSender, type GatewayPayment, type PaymentGateway,
} from "@rinmukti/db";
import { DEMO_SELLER, generateInvoices, invoicesToCsv } from "@rinmukti/seed";
import { createApp } from "../src/app";
import { createMonitor, monitorSecret, openIncidents, operatorAlerts, ownerNotices } from "../src/monitor";
import { createScheduler } from "../src/scheduler";

const SECRET = "m".repeat(64);
const OPERATOR = "operator@naanstop.in";
const ENV = {
  SCHEDULER_SECRET: "s".repeat(64), ALERT_EMAIL: OPERATOR,
  EMAIL_PROVIDER: "resend", RESEND_API_KEY: "re_SECRETKEY", EMAIL_FROM: "a@naanstop.in", EMAIL_ALLOWED_RECIPIENTS: "b@naanstop.in",
};
const TOKEN = "tokmonitor0001";

let db: Db;
let sent: Array<{ key: string; to: string; subject: string; text: string }>;
let mailWorks: boolean;
/** What the pretend payment company says. An error means it cannot be reached. */
let gatewaySays: GatewayPayment[] | Error;
const gateway: PaymentGateway = {
  ...mockGateway({ publicBaseUrl: "http://test" }), name: "razorpay",
  readPayments: async () => { if (gatewaySays instanceof Error) throw gatewaySays; return gatewaySays; },
};
const email: EmailSender = {
  name: "resend", dailyLimit: 50, allows: () => true,
  send: async (m) => { sent.push(m); return mailWorks ? { status: "accepted", ref: "1" } : { status: "retry", note: "busy", maybeSent: false }; },
};
const monitor = (env: Record<string, string | undefined> = ENV, interval = 15) => createMonitor(db, { env, gateway, interval, send: operatorAlerts(env, email) });

beforeEach(async () => {
  sent = []; mailWorks = true; gatewaySays = [];
  vi.spyOn(console, "warn").mockImplementation(() => {});
  db = fromPglite(new PGlite());
  await migrate(db);
  await healthy();
});
afterEach(() => { vi.restoreAllMocks(); });

const healthy = () => db.exec("update scheduler_jobs set last_success = now(), failures = 0, next_due = now() + interval '1 hour', lease_id = null, lease_until = null");
const stop = (job: string) => db.query("update scheduler_jobs set next_due = now() - interval '1 hour' where job = $1", [job]);
/** Moves the incidents and unconfirmed payments into the past, as if this many minutes went by with the monitor running. */
const pass = (minutes: number, watched = true) => db.exec(`
  update service_incidents set opened_at = opened_at - interval '${minutes} minutes', healthy_since = healthy_since - interval '${minutes} minutes',
    last_seen_at = last_seen_at - interval '${watched ? 0 : minutes} minutes';
  update invoice_payment_links set unconfirmed_since = unconfirmed_since - interval '${minutes} minutes', updated_at = updated_at - interval '${minutes} minutes'`);
async function bills() {
  const seller = await upsertSeller(db, DEMO_SELLER);
  await ingestInvoiceCsv(db, seller, "a.csv", invoicesToCsv(generateInvoices(12, 42, "2026-12-17").rows), "2026-12-17");
  await db.query("update buyers set pay_token = $1 where id = (select buyer_id from invoices where status in ('open', 'part_paid') order by buyer_id limit 1)", [TOKEN]);
  return seller;
}

it("turns a missed tick into one alert, one incident and one recovery notice", async () => {
  const run = monitor();
  expect((await run()).ok).toBe(true);
  await stop("reminders");
  expect(await run()).toMatchObject({ ok: true, health: { reminders: "failing", briefings: "ok" } }); // not long enough yet
  expect(sent).toEqual([]);
  await pass(6);
  for (let i = 0; i < 5; i++) expect((await run()).ok).toBe(false);
  expect(await openIncidents(db)).toMatchObject([{ component: "reminders", seen: 6, acknowledgedBy: null }]);
  expect(sent.map((m) => [m.to, m.key])).toEqual([[OPERATOR, "incident-1-alert"]]);
  expect(await ownerNotices(db)).toMatchObject([{ component: "reminders", lastSuccess: expect.any(String) }]);

  await healthy();
  await run();
  expect(await ownerNotices(db)).toEqual([]); // the owner's warning goes at once
  await stop("reminders"); // it comes and goes: still the same incident
  await run();
  await healthy();
  await run();
  await pass(6);
  expect((await run()).ok).toBe(true);
  await run();
  expect(sent.map((m) => m.key)).toEqual(["incident-1-alert", "incident-1-recovery"]);
  expect(sent[1]!.text).toContain("Nobody acknowledged it.");
});

it("names only the part with an expired lease or a failed run", async () => {
  const run = monitor();
  await db.exec("update scheduler_jobs set lease_id = gen_random_uuid(), lease_until = now() - interval '1 second' where job = 'reminders'");
  expect((await run()).health).toMatchObject({ reminders: "failing", briefings: "ok" });
  await healthy();
  await db.exec("update scheduler_jobs set failures = 1 where job = 'briefings'");
  expect((await run()).health).toMatchObject({ reminders: "ok", briefings: "failing" });
});

it("raises nothing for paused work, a short blip or time when nobody was watching", async () => {
  await stop("reminders");
  await stop("briefings");
  expect((await monitor({ BACKGROUND_TIMERS: "off" })()).health).toEqual({
    reminders: "paused", briefings: "paused", payments: "ok", email: "paused", voice: "paused", budget: "paused", backups: "paused" });
  expect((await monitor({ ...ENV, REMINDERS_SCHEDULE: "off" })()).health.reminders).toBe("paused");
  const run = monitor();
  await run();
  await healthy();
  await run(); // a blip
  await pass(30);
  await stop("reminders");
  await run();
  await pass(600, false); // the laptop was closed
  await run();
  expect(await openIncidents(db)).toEqual([]);
  // A local server waits one interval before its first reminder run, so that is not late.
  await pass(16);
  await monitor({ ...ENV, SCHEDULER_SECRET: undefined })();
  expect(await openIncidents(db)).toEqual([]);
  expect(sent).toEqual([]);
});

it("still raises an alert when the only checker runs every 20 minutes", async () => {
  await stop("reminders");
  await monitor()();
  await pass(20, false);
  await monitor()();
  expect(sent.map((m) => m.key)).toEqual(["incident-1-alert"]);
});

it("says switched off, not recovered, when a broken part is paused", async () => {
  await stop("reminders");
  await monitor()();
  await pass(6);
  await monitor()();
  await monitor({ ...ENV, REMINDERS_SCHEDULE: "off" })();
  expect(sent.map((m) => m.subject)).toEqual([
    "Rinmukti: Scheduled reminders need attention (incident 1)", "Rinmukti: Scheduled reminders, switched off (incident 1)"]);
});

it("notices a payment the gateway cannot confirm, then records it once and recovers", async () => {
  await bills();
  const link = await createInvoicePaymentLink(db, gateway, TOKEN, "all");
  const run = monitor();
  gatewaySays = new Error("rzp key SECRET refused");
  await pass(1);
  await checkOpenPayments(db, gateway);
  expect((await run()).health.payments).toBe("ok");
  await pass(16);
  expect((await run()).health).toMatchObject({ payments: "failing", reminders: "ok" });
  expect(sent).toHaveLength(1);
  gatewaySays = [{ id: "pay_1", amount: link.amountPaise, currency: "INR", status: "authorized" }];
  await checkOpenPayments(db, gateway);
  await pass(1);
  expect((await run()).health.payments).toBe("failing"); // the bank agreed, but the money is not taken
  expect((await db.query("select 1 from invoice_gateway_payments")).rows).toHaveLength(0);
  gatewaySays[0]!.status = "captured";
  for (let i = 0; i < 2; i++) { await pass(1); await checkOpenPayments(db, gateway); }
  expect((await db.query("select 1 from invoice_gateway_payments")).rows).toHaveLength(1);
  await run();
  await pass(6);
  expect((await run()).ok).toBe(true);
});

it("tells a failing email provider from one bad address", async () => {
  const seller = await bills();
  const buyer = (await db.query<{ id: number }>("select id from buyers where pay_token = $1", [TOKEN])).rows[0]!.id;
  const add = (delivery: string) => db.query(
    `insert into reminder_messages (seller_id, buyer_id, invoice_ids, channel, tone, language, body, provider, sent_at, sent_on, checks, delivery, recipient, delivery_key, subject, stop_token)
     values ($1, $2, '{1}', 'EMAIL', 'FRIENDLY', 'en', 'x', 'resend', now(), current_date, '[]', $3, 'b@naanstop.in', gen_random_uuid(), 's', md5(random()::text))`, [seller, buyer, delivery]);
  for (const d of ["failed", "bounced", "failed", "unknown"]) await add(d);
  expect((await monitor()()).health.email).toBe("ok");
  await add("failed");
  await add("simulated");
  expect((await monitor()()).health.email).toBe("failing");
  await add("delivered");
  expect((await monitor()()).health.email).toBe("ok");
});

it("warns near a paid provider's limit", async () => {
  const env = { ...ENV, AI_PROVIDER: "openrouter", OPENROUTER_API_KEY: "k", ALLOW_PAID_PROVIDERS: "on", OPENROUTER_DAILY_USD: "0.10", OPENROUTER_TOTAL_USD: "1.00" };
  const spend = (id: string, micros: number) => db.query(
    "insert into provider_spend (provider, request_id, business_day, reserved_micros) values ('openrouter', $1, (now() at time zone 'Asia/Kolkata')::date, $2)", [id, micros]);
  await spend("a", 80_000);
  expect((await monitor(env)()).health.budget).toBe("ok");
  await spend("b", 10_000);
  expect((await monitor(env)()).health.budget).toBe("failing");
});

it("sends one alert from two servers, tries again when sending fails, and gives up in the end", async () => {
  await stop("reminders");
  await monitor()();
  await pass(6);
  mailWorks = false;
  await monitor()();
  expect(sent).toHaveLength(1);
  mailWorks = true;
  await Promise.all([monitor()(), monitor()()]);
  expect(sent.map((m) => m.key)).toEqual(["incident-1-alert", "incident-1-alert"]); // the same key, so the provider sends one
  await db.exec("update service_incidents set alert_sent_at = null");
  mailWorks = false;
  for (let i = 0; i < 15; i++) await monitor()();
  expect(sent.length).toBeLessThanOrEqual(12);
});

it("lets only the monitoring secret check and acknowledge, and the first person keeps it", async () => {
  const run = monitor();
  const app = createApp({ db, authSecret: new Uint8Array(32), gateway, monitor: { secret: SECRET, run } });
  const post = (path: string, body: unknown = {}, secret = SECRET) =>
    app.request("/internal/monitor/" + path, { method: "POST", body: JSON.stringify(body), headers: { authorization: "Bearer " + secret } });
  expect((await post("check", {}, "x".repeat(64))).status).toBe(401);
  expect((await post("incidents/1/ack", { by: "A" }, ENV.SCHEDULER_SECRET)).status).toBe(401);
  expect((await createApp({ db, authSecret: new Uint8Array(32), gateway }).request("/internal/monitor/check", { method: "POST" })).status).toBe(404);
  expect((await post("check")).status).toBe(200);
  await stop("briefings");
  await run();
  await pass(6);
  expect((await post("check")).status).toBe(503);
  expect((await post("incidents/99/ack", { by: "A" })).status).toBe(404);
  expect((await post("incidents/1/ack", { by: " " })).status).toBe(400);
  expect(await (await post("incidents/1/ack", { by: "Asha" })).json()).toEqual({ acknowledgedBy: "Asha" });
  expect(await (await post("incidents/1/ack", { by: "Ravi" })).json()).toEqual({ acknowledgedBy: "Asha" });
  await healthy();
  await run();
  await pass(6);
  await run();
  expect(sent.at(-1)!.text).toContain("Handled by Asha.");
  expect(() => monitorSecret({ MONITOR_SECRET: "short" })).toThrow();
  expect(() => monitorSecret({ MONITOR_SECRET: SECRET, SCHEDULER_SECRET: SECRET })).toThrow();
});

it("keeps customers, keys and links out of alerts and logs", async () => {
  await bills();
  await createInvoicePaymentLink(db, gateway, TOKEN, "all");
  gatewaySays = new Error("down");
  await checkOpenPayments(db, gateway);
  await pass(1);
  await checkOpenPayments(db, gateway);
  await pass(16);
  await stop("reminders");
  await monitor()();
  await pass(6);
  await monitor()();
  expect(sent).toHaveLength(2);
  const names = (await db.query<{ v: string }>("select name as v from buyers union select phone from buyers where phone is not null union select invoice_number from invoices union select legal_name from sellers")).rows.map((r) => r.v);
  const out = JSON.stringify([sent, vi.mocked(console.warn).mock.calls]);
  for (const secret of [...names, TOKEN, "SECRET", "plink_", "+91"]) expect(out).not.toContain(secret);
});

it("recovers a missed reminder run without sending anything twice", async () => {
  await bills();
  const tick = createScheduler(db, "http://test", undefined, 15, true);
  await db.exec("update scheduler_jobs set next_due = now() - interval '2 hours'");
  expect((await monitor()()).health.reminders).toBe("failing");
  await tick();
  const count = async () => (await db.query<{ n: number }>("select count(*)::int as n from reminder_messages")).rows[0]!.n;
  const after = await count();
  await db.exec("update scheduler_jobs set next_due = now()");
  await tick();
  expect(await count()).toBe(after);
  expect((await monitor()()).health.reminders).toBe("ok");
});
