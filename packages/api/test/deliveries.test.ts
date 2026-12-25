import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeEach, expect, it } from "vitest";
import { describeDelivery, describeEvent } from "@rinmukti/core";
import {
  fromPglite, ingestInvoiceCsv, listDeliveries, memoryOutbox, migrate, mockGateway, retryDelivery, runRemindersFor, setBuyerContactPreference, setEmailReminders,
  setOwnerPin, upsertSeller, verifyAuditLog, type Db, type EmailSender,
} from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src";
import { createEmailSender } from "../src/email";

// A fake mail provider stands in for Resend. Nothing here uses the network.
const AT = new Date("2026-12-24T11:00:00+05:30");
const later = (minutes: number) => new Date(AT.getTime() + minutes * 60_000);
const env = { EMAIL_PROVIDER: "resend", RESEND_API_KEY: "re_KEY", EMAIL_FROM: "reminders@rinmukti.in", EMAIL_ALLOWED_RECIPIENTS: "mehta@buyer.in,shah@buyer.in,new@buyer.in", PUBLIC_BASE_URL: "https://api.rinmukti.in" };
const opened: Db[] = [];
let db: Db;
let seller: number;
let sender: EmailSender;
let sent: string[];
let asked: number;
let answer: () => Response;
let lastEvent: () => Response;

const run = (at = AT) => runRemindersFor(db, seller, at, memoryOutbox(), env.PUBLIC_BASE_URL, undefined, sender);
const list = (filter = {}, at = AT) => listDeliveries(db, seller, at, filter);
const mehta = async (at = AT) => (await list({ q: "mehta" }, at)).items.filter((i) => i.kind === "message");
const states = (i: { events: Array<{ state: string }> }) => i.events.map((e) => e.state);

beforeEach(async () => {
  sent = [];
  asked = 0;
  answer = () => Response.json({ id: `re-${sent.length}` });
  lastEvent = () => Response.json({ last_event: "sent" });
  db = fromPglite(new PGlite());
  opened.push(db);
  await migrate(db);
  seller = await upsertSeller(db, DEMO_SELLER);
  await setOwnerPin(db, seller, "2468");
  await ingestInvoiceCsv(db, seller, "x.csv", [
    "invoice_number,buyer_code,buyer_name,buyer_phone,buyer_email,buyer_language,buyer_city,invoice_date,due_date,amount,amount_paid,paid_on",
    "A1,B1,Mehta Fabrics,+919876543210,mehta@buyer.in,en,Surat,2026-11-20,2026-12-21,1000,0,",
    "A2,B2,Patel Mills,+919876543211,,en,Surat,2026-11-20,2026-12-21,1000,0,",
  ].join("\n"), "2026-12-24");
  await setEmailReminders(db, seller, true, "asha@textiles.in", "owner:TAPI", AT);
  sender = createEmailSender(env, async (_url, init) => {
    if (init?.method !== "POST") { asked++; return lastEvent(); }
    sent.push(new Headers(init.headers).get("idempotency-key")!);
    return answer();
  })!;
}, 60_000);
afterAll(async () => { for (const d of opened) await d.close(); });

it("keeps a real email, a simulated message and a planned one apart", async () => {
  await run();
  const all = await list();
  expect(all.items.map((i) => [i.buyerName, i.state]).sort()).toEqual([["Mehta Fabrics", "submitted"], ["Patel Mills", "simulated"]]);
  expect(all.counts).toMatchObject({ simulated: 1, sent: 1, delivered: 0, failed: 0 });
  expect(all.counts.scheduled).toBeGreaterThan(0);
  expect(all.emails30Days).toEqual({ sent: 1, delivered: 0, unknown: 0 }); // the simulated one is not counted
  expect((await list({ group: "scheduled" })).items.every((i) => i.kind === "planned" && i.bills.length === 1)).toBe(true);
  expect((await list({ q: "%" })).items).toEqual([]);
  expect(states((await mehta())[0]!)).toEqual(["sending", "attempt", "submitted"]);
});

it("shows every try, its reason and the next time", async () => {
  answer = () => new Response("", { status: 503 });
  await run();
  const [m] = await mehta();
  expect(states(m!)).toEqual(["sending", "attempt", "retry"]);
  expect(m!.events.at(-1)).toMatchObject({ note: "provider_error", nextAt: later(10).toISOString() });
  expect(m!.canRetry).toBe(false); // it may have been sent
  await expect(retryDelivery(db, seller, m!.id, "owner:TAPI", AT)).rejects.toThrow("cannot be sent again");
});

it("asks the provider when no report arrives, and stops asking when it cannot say", async () => {
  await run();
  await run(later(5));
  expect(asked).toBe(0);
  await run(later(15));
  expect([asked, (await mehta())[0]!.state]).toEqual([1, "submitted"]);
  await run(later(30)); // asked within the hour
  expect(asked).toBe(1);
  lastEvent = () => new Response("", { status: 401 });
  await run(later(80));
  expect((await mehta())[0]!.state).toBe("submitted");
  lastEvent = () => Response.json({ last_event: "opened" });
  await run(later(145));
  expect((await mehta())[0]!.state).toBe("delivered");
  expect(sent).toHaveLength(1);
});

it("checks contact hours before the first try too", async () => {
  // Saved, then the process died before the provider was called.
  answer = () => { throw new Error("down"); };
  await run();
  await db.query("update reminder_messages set attempts = 0, maybe_sent = false, next_attempt_at = $1 where delivery = 'sending'", [AT]);
  await run(new Date("2026-12-24T22:00:00+05:30"));
  expect(sent).toHaveLength(1);
  expect((await mehta())[0]!.events.at(-1)).toMatchObject({ state: "retry", note: "contact_hours" });
});

it("slows down when the provider asks", async () => {
  await setBuyerContactPreference(db, seller, "B2", { email: "shah@buyer.in" }, "owner:TAPI");
  answer = () => new Response("", { status: 429 });
  expect((await run()).emails).toEqual({ sent: 0, waiting: 2, failed: 0 });
  expect(sent).toHaveLength(1);
});

it("plans a certain failure again once, and sends it through the usual rules", async () => {
  answer = () => new Response("", { status: 422 });
  await run();
  const [m] = await mehta();
  expect(m).toMatchObject({ state: "failed", canRetry: true });
  const other = await upsertSeller(db, { ...DEMO_SELLER, code: "OTHER", udyamNumber: null });
  await expect(retryDelivery(db, other, m!.id, "owner:OTHER", AT)).rejects.toThrow("No such reminder");
  const pressed = await Promise.allSettled([1, 2].map(() => retryDelivery(db, seller, m!.id, "owner:TAPI", AT)));
  expect(pressed.filter((p) => p.status === "fulfilled")).toHaveLength(1);
  expect(sent).toHaveLength(1); // nothing goes out until the next run
  answer = () => Response.json({ id: "re-9" });
  await Promise.all([run(later(5)), run(later(5))]); // a manual and a scheduled run
  expect(new Set(sent).size).toBe(2);
  expect(sent).toHaveLength(2);
  const now = await mehta();
  expect(now.map((x) => x.state)).toEqual(["submitted", "failed"]);
  expect(now[1]).toMatchObject({ retried: true, canRetry: false });
  expect(states(now[1]!).at(-1)).toBe("requested");
  expect((await verifyAuditLog(db)).ok).toBe(true);
});

it("stops offering another try after three failures, a payment or an opt-out", async () => {
  answer = () => new Response("", { status: 422 });
  for (let i = 0; i < 3; i++) {
    await run(later(i * 5));
    const [m] = await mehta();
    expect(m!.canRetry).toBe(i < 2);
    if (i < 2) await retryDelivery(db, seller, m!.id, "owner:TAPI", later(i * 5));
  }
  await db.query("update reminder_messages set delivery = 'cancelled' where id < (select max(id) from reminder_messages) and delivery = 'failed'");
  expect((await mehta())[0]!.canRetry).toBe(true);
  await setBuyerContactPreference(db, seller, "B1", { optedOut: true }, "owner:TAPI");
  expect((await mehta())[0]).toMatchObject({ canRetry: false, blocker: "opted_out" });
  await setBuyerContactPreference(db, seller, "B1", { optedOut: false }, "owner:TAPI");
  await db.query("update invoices set status = 'paid', amount_paid = amount, paid_on = '2026-12-24' where invoice_number = 'A1'");
  expect((await mehta())[0]).toMatchObject({ canRetry: false, blocker: "paid" });
});

it("offers another try after a bounce only when the address was corrected", async () => {
  await run();
  await db.query("update reminder_messages set delivery = 'bounced', delivery_note = 'permanent' where delivery = 'submitted'");
  expect((await mehta())[0]!.canRetry).toBe(false);
  await setBuyerContactPreference(db, seller, "B1", { email: "new@buyer.in" }, "owner:TAPI");
  expect((await mehta())[0]!.canRetry).toBe(true);
});

it("hides payment links from people who do not send reminders, and refuses an unknown filter", async () => {
  await run();
  const app = createApp({ db, authSecret: new Uint8Array(32), gateway: mockGateway({ publicBaseUrl: "http://test" }), now: () => AT });
  const post = async (path: string, body: object, token = "") => (await app.request(`/api/owner${path}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) })).json() as any;
  const { token } = await post("/login", { code: "TAPI", pin: "2468" });
  await post("/team", { name: "Vi", phone: "9876500009", role: "VIEWER", pin: "482913" }, token);
  const first = await post("/login", { code: "TAPI", phone: "9876500009", pin: "482913" });
  const viewer = (await post("/me/pin", { current: "482913", next: "918273" }, first.token)).token;
  const get = (path: string, t: string) => app.request(`/api/owner${path}`, { headers: { authorization: `Bearer ${t}` } });
  expect(await (await get("/deliveries", token)).text()).toMatch(/\/b\/(?!hidden)/);
  expect(await (await get("/deliveries", viewer)).text()).not.toMatch(/\/b\/(?!hidden)/);
  expect((await get("/deliveries?group=nope", token)).status).toBe(400);
});

it("never describes a simulated message, an unanswered call and an answered call alike", () => {
  const say = (kind: "message" | "call", state: string) => describeDelivery({ kind, state });
  const told = [say("message", "simulated"), say("call", "simulated"), say("call", "no-answer"), say("call", "completed"), say("message", "delivered"), say("message", "unknown")];
  expect(new Set(told.map((d) => d.label)).size).toBe(told.length);
  expect(told.map((d) => d.group)).toEqual(["simulated", "simulated", "failed", "delivered", "delivered", "unknown"]);
  for (const s of ["busy", "no-answer", "failed", "canceled", "rejected"]) expect(say("call", s).group).toBe("failed");
  expect(describeDelivery({ kind: "message", state: "failed", blocker: "paid" }).next).toContain("Nothing to do");
  expect(describeEvent("message", "retry", "busy", "5 pm")).toBe("The email service was busy. Not sent. Next try after 5 pm.");
});
