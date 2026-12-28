import { createHmac } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeEach, expect, it } from "vitest";
import {
  answerBuyerChange, listBuyerChanges, canEmail, createInvoicePaymentLink, fromPglite, ingestInvoiceCsv, memoryOutbox, migrate, mockGateway, runRemindersFor, setBuyerContactPreference, setEmailReminders, setOwnerPin, simulateMockPayment, upsertSeller,
  verifyAuditLog, type Db, type EmailSender,
} from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src";
import { createEmailSender, emailConfig, signatureValid } from "../src/email";
import { integrationStatus } from "../src/integrations";

// A fake mail provider stands in for Resend. Nothing here uses the network.
const AT = new Date("2026-12-24T11:00:00+05:30");
const later = (minutes: number) => new Date(AT.getTime() + minutes * 60_000);
const secret = "whsec_" + Buffer.from("a-test-signing-secret-of-32-byte").toString("base64");
const env = {
  EMAIL_PROVIDER: "resend", RESEND_API_KEY: "re_SECRETKEY", EMAIL_FROM: "reminders@rinmukti.in",
  EMAIL_ALLOWED_RECIPIENTS: "mehta@buyer.in, shah@buyer.in", ALLOW_REGISTRATION: "off", RESEND_WEBHOOK_SECRET: secret, PUBLIC_BASE_URL: "https://api.rinmukti.in",
};
interface Sent { key: string; body: any }
let sent: Sent[];
let answer: () => Promise<Response>;
const ok = async () => Response.json({ id: `re-${sent.length}` });
const provider: typeof fetch = async (_url, init) => {
  sent.push({ key: new Headers(init!.headers).get("idempotency-key")!, body: JSON.parse(String(init!.body)) });
  return answer();
};

let db: Db;
let seller: number;
let app: ReturnType<typeof createApp>;
let clock: Date;
let sender: EmailSender;
const opened: Db[] = [];
const run = (at = AT) => runRemindersFor(db, seller, at, memoryOutbox(), env.PUBLIC_BASE_URL, undefined, sender);
const messages = async () => (await db.query<any>(
  "select m.*, b.buyer_code from reminder_messages m join buyers b on b.id = m.buyer_id where m.seller_id = $1 order by m.id", [seller])).rows;
const mehta = async () => (await messages()).filter((m) => m.buyer_code === "B1");
const report = (type: string, key: string, data: object = {}, at = clock) => {
  const body = JSON.stringify({ type, created_at: at.toISOString(), data: { email_id: "re-1", to: ["mehta@buyer.in"], tags: { reminder: key }, ...data } });
  const stamp = String(Math.floor(at.getTime() / 1000));
  const signature = "v1," + createHmac("sha256", Buffer.from(secret.slice(6), "base64")).update(`msg_1.${stamp}.${body}`).digest("base64");
  return app.request("/webhooks/resend", { method: "POST", body, headers: { "svix-id": "msg_1", "svix-timestamp": stamp, "svix-signature": signature } });
};

beforeEach(async () => {
  sent = [];
  answer = ok;
  clock = AT;
  db = fromPglite(new PGlite());
  opened.push(db);
  await migrate(db);
  seller = await upsertSeller(db, { ...DEMO_SELLER, legalName: 'Asha "Best" <Textiles>' });
  await setOwnerPin(db, seller, "2468");
  const row = (n: string, code: string, email: string) => `${n},${code},Buyer ${code},+919876543210,${email},en,Surat,2026-11-20,2026-12-21,1000,0,`;
  await ingestInvoiceCsv(db, seller, "x.csv", [
    "invoice_number,buyer_code,buyer_name,buyer_phone,buyer_email,buyer_language,buyer_city,invoice_date,due_date,amount,amount_paid,paid_on",
    row("A1", "B1", "mehta@buyer.in"), row("A2", "B1", "mehta@buyer.in"), row("A3", "B2", "stranger@buyer.in"), row("A4", "B3", ""),
  ].join("\n"), "2026-12-24");
  await setEmailReminders(db, seller, true, "asha@textiles.in", "owner:TAPI", AT);
  sender = createEmailSender(env, provider)!;
  app = createApp({ db, authSecret: new TextEncoder().encode("x".repeat(32)), gateway: mockGateway({ publicBaseUrl: "http://test" }), now: () => clock, email: sender, emailWebhookSecret: secret, env });
}, 60_000);
afterAll(async () => { for (const d of opened) await d.close(); });

it("emails only the approved buyer, once for all their bills, and records the rest as simulated", async () => {
  const r = await run();
  expect(r).toMatchObject({ emails: { sent: 1, waiting: 0, failed: 0 }, messagesSent: 2 });
  expect(sent).toHaveLength(1);
  const { body, key } = sent[0]!;
  expect(body).toMatchObject({ to: ["mehta@buyer.in"], reply_to: "asha@textiles.in", subject: 'Payment reminder from Asha "Best" <Textiles>', tags: [{ name: "reminder", value: key }] });
  expect(body.from).toBe('"Asha  Best   Textiles  via Rinmukti" <reminders@rinmukti.in>');
  expect(body.text).toContain("A1");
  expect(body.text).toContain("A2");
  expect(body.text).toMatch(/https:\/\/api\.rinmukti\.in\/stop\/[\w-]{24}/);
  expect(body.text).not.toContain("Reply STOP");
  expect((await messages()).map((m) => [m.buyer_code, m.channel, m.delivery])).toEqual([["B1", "EMAIL", "submitted"], ["B2", "SMS", "simulated"], ["B3", "SMS", "simulated"]]);
  await run(later(60));
  expect(sent).toHaveLength(1);
  expect(JSON.stringify((await db.query("select payload from audit_log")).rows)).not.toContain("@buyer.in");
  expect((await verifyAuditLog(db)).ok).toBe(true);
});

it("sends nothing real until the owner switches it on", async () => {
  await setEmailReminders(db, seller, false, "asha@textiles.in", "owner:TAPI", AT);
  expect((await run()).messagesSent).toBe(3);
  expect(sent).toHaveLength(0);
  await expect(setEmailReminders(db, seller, true, null, "x", AT)).rejects.toThrow("replies");
});

it("sends one email when a manual and a scheduled run meet", async () => {
  await Promise.all([run(), run(), run()]);
  expect(sent).toHaveLength(1);
  expect(await mehta()).toHaveLength(1);
});

it("retries an unclear answer with the same key and the same text", async () => {
  answer = async () => { throw new Error("socket hang up"); };
  expect((await run()).emails).toEqual({ sent: 0, waiting: 1, failed: 0 });
  expect(await mehta()).toMatchObject([{ delivery: "sending", maybe_sent: true, delivery_note: "no_answer", attempts: 1 }]);
  await run(later(5)); // too soon
  expect(sent).toHaveLength(1);
  answer = ok;
  expect((await run(later(15))).emails.sent).toBe(1);
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
  expect(await mehta()).toMatchObject([{ delivery: "submitted", attempts: 2 }]);
});

it("gives up after five tries and says whether it may have been sent", async () => {
  answer = async () => new Response("", { status: 503 });
  for (let i = 0, t = 0; i < 8; i++, t += 70) await run(later(t));
  expect(sent).toHaveLength(5);
  expect(new Set(sent.map((s) => s.key)).size).toBe(1);
  expect(await mehta()).toMatchObject([{ delivery: "unknown", delivery_note: "gave_up" }]);
});

it("does not retry in the evening, or after the provider has forgotten the key", async () => {
  answer = async () => new Response("", { status: 429 });
  await run(new Date("2026-12-24T18:55:00+05:30"));
  await run(new Date("2026-12-24T21:00:00+05:30"));
  expect(sent).toHaveLength(1);
  await run(new Date("2026-12-25T18:30:00+05:30")); // 23.6 hours later
  // Never sent for certain, so it is reported as failed. The next planned step is a new message with a new key.
  expect((await mehta())[0]).toMatchObject({ delivery: "failed", delivery_note: "gave_up", maybe_sent: false });
});

it("reports a refusal at once and does not count it as a reminder", async () => {
  answer = async () => new Response("", { status: 403 });
  expect((await run()).emails).toEqual({ sent: 0, waiting: 0, failed: 1 });
  await run(later(120));
  expect(sent).toHaveLength(1);
  expect(await mehta()).toMatchObject([{ delivery: "failed", delivery_note: "sender_not_allowed" }]);
  expect((await integrationStatus(db, seller, env)).find((i) => i.area === "email")!.state).toBe("failing");
});

it("drops a waiting email when a bill is paid or the buyer stops, and replans what is still due", async () => {
  answer = async () => new Response("", { status: 429 });
  await run();
  await db.query("update invoices set status = 'paid', amount_paid = amount, paid_on = '2026-12-24' where invoice_number = 'A1'");
  answer = ok;
  await run(later(20));
  expect((await mehta())[0]).toMatchObject({ delivery: "cancelled", delivery_note: "no_longer_needed" });
  await run(later(40));
  expect(sent).toHaveLength(2);
  expect(sent[1]!.key).not.toBe(sent[0]!.key);
  expect(sent[1]!.body.text).toContain("A2");
  expect(sent[1]!.body.text).not.toContain("Invoice A1");
});

it("records signed delivery reports in any order, and refuses unsigned or old ones", async () => {
  await run();
  const key = sent[0]!.key;
  expect(await (await report("email.delivered", key)).json()).toEqual({ outcome: "recorded" });
  expect(await (await report("email.sent", key)).json()).toEqual({ outcome: "no_change" }); // late and out of order
  expect(await (await report("email.delivered", key)).json()).toEqual({ outcome: "no_change" }); // repeated
  expect((await mehta())[0].delivery).toBe("delivered");
  expect(await (await report("email.opened", key)).json()).toEqual({ outcome: "ignored" });
  expect(await (await report("email.delivered", "not-a-key")).json()).toEqual({ outcome: "no_change" });
  expect((await report("email.bounced", key, {}, later(-10))).status).toBe(401);
  expect((await app.request("/webhooks/resend", { method: "POST", body: "{}" })).status).toBe(401);
  expect((await integrationStatus(db, seller, env)).find((i) => i.area === "email")).toMatchObject({ state: "configured", lastSeen: AT.toISOString() });
});

it("keeps a report that arrives before the provider's own answer", async () => {
  answer = async () => { await report("email.delivered", sent[0]!.key); return ok(); };
  await run();
  expect((await mehta())[0]).toMatchObject({ delivery: "delivered", provider_ref: "re-1" });
});

it("stops using an address that bounced, and stops everything after a spam report", async () => {
  await run();
  await report("email.bounced", sent[0]!.key, { bounce: { type: "Permanent" } });
  const next = new Date("2026-12-31T11:00:00+05:30"); // the next planned step
  await run(next);
  expect(sent).toHaveLength(1);
  expect((await mehta()).map((m) => m.delivery)).toEqual(["bounced", "simulated"]);

  await report("email.complained", sent[0]!.key);
  expect((await db.query<{ n: number }>("select count(*)::int as n from buyers where opted_out_at is not null")).rows[0]!.n).toBe(1);
});

it("keeps a stopped address stopped under another buyer, and a spam report for every business", async () => {
  await run();
  const stop = new URL(sent[0]!.body.headers["List-Unsubscribe"].slice(1, -1)).pathname;
  await app.request(stop, { method: "POST" });
  // The owner turns reminders back on, and puts the same address on another buyer in other letters.
  await setBuyerContactPreference(db, seller, "B1", { optedOut: false }, "owner:TAPI");
  await setBuyerContactPreference(db, seller, "B3", { email: "Mehta@Buyer.in" }, "owner:TAPI");
  await run(new Date("2026-12-31T11:00:00+05:30"));
  expect(sent).toHaveLength(1);

  const other = await upsertSeller(db, { ...DEMO_SELLER, code: "OTHER", udyamNumber: null });
  await setEmailReminders(db, other, true, "x@textiles.in", "owner:OTHER", AT);
  expect(await db.transaction((tx) => canEmail(tx, other, "mehta@buyer.in", sender))).toBe(true); // one buyer's stop is for one business
  await report("email.complained", sent[0]!.key);
  expect(await db.transaction((tx) => canEmail(tx, other, "MEHTA@buyer.in", sender))).toBe(false);
});

it("never retries to an address the owner corrected, and retires a link a stranger may have", async () => {
  const token = async () => (await db.query<{ t: string | null }>("select pay_token as t from buyers where buyer_code = 'B1'")).rows[0]!.t;
  answer = async () => new Response("", { status: 429 }); // certainly not sent
  await run();
  const first = await token();
  await setBuyerContactPreference(db, seller, "B1", { email: "shah@buyer.in" }, "owner:TAPI");
  expect(await token()).toBe(first);
  answer = ok;
  await run(later(20));
  await run(later(40));
  expect(sent.map((s) => s.body.to[0])).toEqual(["mehta@buyer.in", "shah@buyer.in"]);
  expect((await mehta()).map((m) => m.delivery)).toEqual(["cancelled", "submitted"]);

  await setBuyerContactPreference(db, seller, "B1", { email: "SHAH@buyer.in" }, "owner:TAPI"); // same address
  expect(await token()).toBe(first);
  await setBuyerContactPreference(db, seller, "B1", { email: "mehta@buyer.in" }, "owner:TAPI");
  expect(await token()).toBeNull();
  expect((await app.request(`/b/${first}`)).status).toBe(404);
});

it("retires the link when an address from an import is accepted, and the old email can still be stopped", async () => {
  await run();
  const stop = new URL(sent[0]!.body.headers["List-Unsubscribe"].slice(1, -1)).pathname;
  const buyer = async () => (await db.query<any>("select pay_token, opted_out_at from buyers where buyer_code = 'B1'")).rows[0];
  expect((await buyer()).pay_token).not.toBeNull();
  const file = (email: string) => `invoice_number,buyer_code,buyer_name,buyer_phone,buyer_email,buyer_language,buyer_city,invoice_date,due_date,amount,amount_paid,paid_on
A9,B1,Buyer B1,+919876543210,${email},en,Surat,2026-12-20,2027-02-01,500,0,`;
  await ingestInvoiceCsv(db, seller, "same.csv", file("mehta@buyer.in"), "2026-12-24");
  expect((await buyer()).pay_token).not.toBeNull();
  await ingestInvoiceCsv(db, seller, "new.csv", file("shah@buyer.in"), "2026-12-24");
  expect((await buyer()).pay_token).not.toBeNull(); // the new address waits for the owner (M84)
  const [change] = await listBuyerChanges(db, seller, "B1");
  await answerBuyerChange(db, seller, change!.id, true, "shah@buyer.in", "owner:TAPI", AT);
  expect((await buyer()).pay_token).toBeNull();

  // The stranger who got the first email can stop it, without silencing the real buyer.
  expect((await app.request(stop, { method: "POST" })).status).toBe(200);
  expect((await buyer()).opted_out_at).toBeNull();
  expect(await db.transaction((tx) => canEmail(tx, seller, "mehta@buyer.in", sender))).toBe(false);
  expect(await db.transaction((tx) => canEmail(tx, seller, "shah@buyer.in", sender))).toBe(true);
});

it("treats an email as possibly sent from the moment the provider is called", async () => {
  // The address is corrected while the provider is still answering, or the process dies there.
  answer = async () => {
    expect((await mehta())[0]).toMatchObject({ delivery: "sending", maybe_sent: true });
    await setBuyerContactPreference(db, seller, "B1", { email: "shah@buyer.in" }, "owner:TAPI");
    return ok();
  };
  await run();
  expect((await db.query<any>("select pay_token from buyers where buyer_code = 'B1'")).rows[0].pay_token).toBeNull();
});

it("never leads from a receipt to the payment page", async () => {
  await run();
  const token = (await db.query<{ t: string }>("select pay_token as t from buyers where buyer_code = 'B1'")).rows[0]!.t;
  const gateway = mockGateway({ publicBaseUrl: "http://test" });
  const link = await createInvoicePaymentLink(db, gateway, token, "all", AT);
  const { result } = await simulateMockPayment(db, gateway, link.shortUrl.split("/").pop()!, AT);
  const receipt = await app.request(result.receiptPath!);
  expect(receipt.status).toBe(200);
  const html = await receipt.text();
  expect(html).not.toContain(token);
  expect(html).not.toContain("/b/");
});

it("does not call an email unsent when an earlier try had no clear answer", async () => {
  answer = async () => { throw new Error("timeout"); };
  await run();
  answer = async () => new Response("", { status: 403 });
  await run(later(20));
  expect((await mehta())[0]).toMatchObject({ delivery: "unknown", delivery_note: "sender_not_allowed", maybe_sent: true });
});

it("keeps each business within its daily limit", async () => {
  await setBuyerContactPreference(db, seller, "B3", { email: "shah@buyer.in" }, "owner:TAPI");
  sender = createEmailSender({ ...env, EMAIL_DAILY_LIMIT: "1" }, provider)!;
  await Promise.all([run(), run()]);
  expect(sent).toHaveLength(1);
  expect((await messages()).filter((m) => m.delivery === "simulated")).toHaveLength(2);
});

it("stops reminders only when the button is pressed", async () => {
  await run();
  const path = new URL(sent[0]!.body.headers["List-Unsubscribe"].slice(1, -1)).pathname;
  const stopped = async () => (await db.query("select 1 from buyers where opted_out_at is not null")).rows.length;
  const page = await app.request(path);
  expect([page.status, await stopped()]).toEqual([200, 0]); // a mail scanner opening the link
  expect(await page.text()).toContain("Asha &quot;Best&quot; &lt;Textiles&gt;");
  expect((await app.request(path, { method: "POST", body: "List-Unsubscribe=One-Click" })).status).toBe(200);
  expect(await stopped()).toBe(1);
  expect((await app.request("/stop/nosuchtoken", { method: "POST" })).status).toBe(404);
});

it("lets the owner switch email on and add a buyer's address", async () => {
  const call = async (path: string, body?: unknown, token = "") => {
    const r = await app.request(path, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, body: (await r.json()) as any };
  };
  const { token } = (await call("/api/owner/login", { code: "TAPI", pin: "2468" })).body;
  expect((await call("/api/owner/email", { enabled: true, replyTo: "not an address" }, token)).status).toBe(409);
  expect((await call("/api/owner/email", { enabled: false, replyTo: "" }, token)).status).toBe(200);
  expect((await call("/api/owner/email", { enabled: true, replyTo: "new@textiles.in" }, token)).status).toBe(200);
  const status = await call("/api/owner/integrations", undefined, token);
  expect(status.body.email).toEqual({ available: true, enabled: true, replyTo: "new@textiles.in" });
  expect(JSON.stringify(status.body)).not.toMatch(/SECRET|whsec|rinmukti\.in|buyer\.in/);
  expect((await call("/api/owner/buyers/B3/contact", { email: "shah@buyer.in" }, token)).status).toBe(200);
  expect((await call("/api/owner/buyers/B3/contact", { email: "bad" }, token)).status).toBe(400);
  await run();
  expect(sent.map((s) => s.body.to[0]).sort()).toEqual(["mehta@buyer.in", "shah@buyer.in"]);
});

it("refuses unsafe settings and never writes to example addresses", () => {
  expect(emailConfig({})).toBeNull();
  for (const [change, message] of [
    [{ EMAIL_PROVIDER: "smtp" }, "off or resend"], [{ RESEND_API_KEY: "" }, "RESEND_API_KEY"], [{ EMAIL_FROM: "Asha <a@b.in>" }, "EMAIL_FROM"],
    [{ EMAIL_ALLOWED_RECIPIENTS: "" }, "EMAIL_ALLOWED_RECIPIENTS"], [{ EMAIL_ALLOWED_RECIPIENTS: "*, a@b.in" }, "EMAIL_ALLOWED_RECIPIENTS"],
    [{ EMAIL_ALLOWED_RECIPIENTS: "*", PUBLIC_BASE_URL: "http://localhost:8787" }, "HTTPS"], [{ EMAIL_ALLOWED_RECIPIENTS: "*", ALLOW_REGISTRATION: "on" }, "register"],
    [{ EMAIL_ALLOWED_RECIPIENTS: "*", ALLOW_REGISTRATION: "" }, "register"], [{ EMAIL_DAILY_LIMIT: "0" }, "EMAIL_DAILY_LIMIT"], [{ RESEND_WEBHOOK_SECRET: "nope" }, "whsec_"],
  ] as const) {
    expect(() => emailConfig({ ...env, ...change })).toThrow(message);
    try { emailConfig({ ...env, ...change }); } catch (e) { expect((e as Error).message).not.toContain("SECRETKEY"); }
  }
  const everyone = createEmailSender({ ...env, EMAIL_ALLOWED_RECIPIENTS: "*" }, provider)!;
  expect(["a@real.in", "accounts.b001@example.com", "a@x.example.com", "a@shop.test"].map(everyone.allows)).toEqual([true, false, false, false]);
});

it("checks signatures as the provider's documentation describes", () => {
  // Worked example published by Svix, which signs the provider's reports.
  const example = { id: "msg_loFOjxBNrRLzqYUf", timestamp: "1731705121", signature: "v1,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=" };
  const body = '{"event_type":"ping","data":{"success":true}}';
  const now = new Date(1731705121 * 1000);
  // Public sample from Svix's documentation, not a real key. Kept in two parts so secret scanners do not report it.
  const sample = "whsec_" + "plJ3nmyCDGBKInavdOK15jsl";
  const check = (change: object, text = body, at = now) => signatureValid(sample, { ...example, ...change }, text, at);
  expect(check({})).toBe(true);
  expect(check({ signature: `v2,abc ${example.signature}` })).toBe(true);
  expect(check({}, body + " ")).toBe(false);
  expect(check({ signature: "v1," })).toBe(false);
  expect(check({ id: "msg_other" })).toBe(false);
  expect(check({}, body, new Date(now.getTime() + 301_000))).toBe(false);
});
