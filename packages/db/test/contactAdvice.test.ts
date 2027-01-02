import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { approachFor } from "@rinmukti/core";
import { DEMO_SELLER } from "@rinmukti/seed";
import {
  contactAdvice, dispatchReminders, fromPglite, getTaskWhatsAppOffers, ingestInvoiceCsv, listDeliveries, makePromise, memoryOutbox, migrate,
  proposePlan, reportDispute, reviewPlan, runRemindersFor, setBuyerContactPreference, upsertSeller, type Db, type Outbox,
} from "../src";

const TODAY = "2026-12-24"; // a Thursday
const ist = (s: string) => new Date(`${s}+05:30`);
const NOW = ist(`${TODAY}T11:00:00`);
const URL_ = "https://demo.example.com";
const HEAD = "invoice_number,buyer_code,buyer_name,buyer_phone,buyer_language,buyer_city,invoice_date,due_date,amount,amount_paid,paid_on";
const buyer = (code: string, n: number) => `${code},Buyer ${code},+9198765432${n},en,Pune`;
/** Paid bills, one a month, each `late` days after its due date. */
const paid = (code: string, n: number, late: number[]) => late.map((d, i) =>
  `${code}P${i},${buyer(code, n)},2026-0${i + 2}-01,2026-0${i + 3}-01,1000,1000,2026-0${i + 3}-${String(1 + d).padStart(2, "0")}`);
const open = (code: string, n: number, due: string, k = 1) => `${code}${k},${buyer(code, n)},2026-11-01,${due},1000,0,`;

const dbs: Db[] = [];
let db: Db, seller: number;
beforeEach(async () => {
  db = fromPglite(new PGlite());
  dbs.push(db);
  await migrate(db);
  seller = await upsertSeller(db, DEMO_SELLER);
  await ingestInvoiceCsv(db, seller, "x.csv", [HEAD,
    ...paid("LOYAL", 10, [0, 0, 2, 0, 3, 0]), open("LOYAL", 10, "2026-12-18"),
    ...paid("LATE", 11, [0, 9, 0, 12]), open("LATE", 11, "2026-12-18"), open("LATE", 11, "2026-12-20", 2),
    open("NEW", 12, "2026-12-18"),
  ].join("\n"), TODAY);
  await db.query("update buyers set whatsapp_opt_in = true");
}, 60_000);
afterAll(async () => { for (const d of dbs) await d.close(); });

const advice = async (code: string, at = NOW) => (await contactAdvice(db, seller, at, [code])).get(code)!;
const id = async (sql: string, p: unknown[]) => Number((await db.query<{ id: number }>(sql, p)).rows[0]!.id);
const billId = (no: string) => id("select id from invoices where invoice_number = $1", [no]);
const buyerId = (code: string) => id("select id from buyers where buyer_code = $1", [code]);
const send = (at: Date, outbox: Outbox = memoryOutbox()) => dispatchReminders(db, seller, at, outbox, { baseUrl: URL_ });
const messages = async (code: string) => (await db.query<{ body: string; delivery: string }>("select body, delivery from reminder_messages where buyer_id = $1 order by id", [await buyerId(code)])).rows;
/** Puts a bill on the Calls list. */
const task = async (no: string) => db.query(
  "insert into invoice_reminders (invoice_id, offset_days, tone, planned_for, status, decided_at) values ($1, 99, 'ESCALATE', $2, 'owner_action', $3)", [await billId(no), TODAY, NOW]);
const offer = async (code: string, at = NOW) => (await getTaskWhatsAppOffers(db, seller, TODAY, URL_, await contactAdvice(db, seller, at, [code]))).get(code)!;
const text = (o: Awaited<ReturnType<typeof offer>>) => ("url" in o ? new URL(o.url).searchParams.get("text")! : JSON.stringify(o));

describe("M79: advice before the next contact", () => {
  it("knows a loyal buyer's first delay, a buyer who is often late, and one without history", async () => {
    expect(await advice("LOYAL")).toMatchObject({ approach: "gentle", paidBills: 6, lateBills: 0, overdueDays: 6, contacts: 0, last: null, nextAllowed: null });
    expect(await advice("LATE")).toMatchObject({ approach: "usual", paidBills: 4, lateBills: 2 });
    expect(await advice("NEW")).toMatchObject({ approach: "limited", paidBills: 0 });
    expect((await contactAdvice(db, seller + 1, NOW, ["LOYAL"])).size).toBe(0);
  });

  it("offers the loyal buyer a friendly message and nobody a harsher one, with nothing private in it", async () => {
    for (const no of ["LOYAL1", "LATE1"]) await task(no);
    const [kind, firm] = [text(await offer("LOYAL")), text(await offer("LATE"))];
    expect(kind).toContain("a reminder from");
    expect(firm).toContain("is overdue");
    expect((await getTaskWhatsAppOffers(db, seller, TODAY, URL_, new Map())).get("LATE")).toEqual({ blocked: "unsure" });
    for (const m of [kind, firm]) expect(m).not.toMatch(/score|risk|first delay|late in the last|missed|credit limit/i);
  });

  it("asks for a personal look after two missed dates, and answers a reply before anything else", async () => {
    const late = await buyerId("LATE");
    for (const d of ["2026-12-01", "2026-12-10"]) await db.query(
      "insert into invoice_promises (seller_id, buyer_id, invoice_id, promised_on, status, made_at, decided_at) values ($1, $2, $3, $4, 'broken', $5, $5)", [seller, late, await billId("LATE1"), d, NOW]);
    expect(await advice("LATE")).toMatchObject({ approach: "missed", missedDates: 2 });
    await db.query("update buyers set pay_token = 'token-late' where id = $1", [late]);
    await proposePlan(db, "token-late", await billId("LATE1"), ["2026-12-28", "2027-01-04"], ["", ""], NOW);
    expect(await advice("LATE", ist(`${TODAY}T12:00:00`))).toMatchObject({ approach: "reply", reply: { kind: "plan", on: TODAY } });
  });

  it("holds a disputed, promised or planned bill, shows when to look again, and leaves the buyer's other bill alone", async () => {
    const late = await buyerId("LATE");
    await db.query("update buyers set pay_token = 'token-late' where id = $1", [late]);
    await makePromise(db, "token-late", [await billId("LATE1")], "2026-12-30", NOW);
    const a = await advice("LATE");
    expect(a.holds).toEqual([{ bill: "LATE1", kind: "promise", on: "2026-12-30" }]);
    expect([approachFor(a, ["LATE1"]), approachFor(a, ["LATE1", "LATE2"])]).toEqual(["held", "usual"]);
    await send(NOW);
    expect((await messages("LATE")).map((m) => [m.body.includes("LATE1"), m.body.includes("LATE2")])).toEqual([[false, true]]);

    // Disputing the same bill ends the promise. The hold stays, now without an end date.
    await reportDispute(db, "token-late", await billId("LATE1"), "Wrong invoice or amount", "Two rolls missing", NOW);
    expect((await advice("LATE")).holds).toEqual([{ bill: "LATE1", kind: "dispute", on: TODAY }]);

    // A plan shows its next payment, not its last one.
    await db.query("update buyers set pay_token = 'token-loyal' where buyer_code = 'LOYAL'");
    const plan = await proposePlan(db, "token-loyal", await billId("LOYAL1"), ["2026-12-28", "2027-01-20"], ["", ""], NOW);
    await reviewPlan(db, seller, plan!.id, true, "", NOW);
    expect((await advice("LOYAL")).holds).toEqual([{ bill: "LOYAL1", kind: "plan", on: "2026-12-28" }]);
  });

  it("uses the same limit for advice, automatic reminders and the owner's own WhatsApp, on any channel", async () => {
    await task("LATE1");
    await send(NOW);
    const after = await advice("LATE", ist(`${TODAY}T15:00:00`));
    expect(after).toMatchObject({ contacts: 1, last: { on: TODAY, channel: "WHATSAPP", unsure: false }, limitReached: true, nextAllowed: ist("2026-12-25T10:00:00").toISOString() });
    expect(await offer("LATE", ist(`${TODAY}T15:00:00`))).toEqual({ blocked: "limit" });
    // A stop and a switch to SMS do not get around it.
    await setBuyerContactPreference(db, seller, "LATE", { whatsappOptIn: false }, "test");
    expect(await advice("LATE", ist(`${TODAY}T15:00:00`))).toMatchObject({ limitReached: true });
    await setBuyerContactPreference(db, seller, "LATE", { optedOut: true }, "test");
    expect(await advice("LATE", ist("2026-12-25T11:00:00"))).toMatchObject({ approach: "stopped", nextAllowed: null });
    expect(await offer("LATE", ist("2026-12-25T11:00:00"))).toEqual({ blocked: "opted_out" });
  });

  it("checks an unclear message before writing another one", async () => {
    await task("LOYAL1");
    await send(NOW);
    await db.query("update reminder_messages set channel = 'EMAIL', delivery = 'unknown', recipient = 'a@b.in', delivery_key = gen_random_uuid() where buyer_id = $1", [await buyerId("LOYAL")]);
    const tomorrow = ist("2026-12-25T11:00:00"); // the daily limit is free again
    expect(await advice("LOYAL", tomorrow)).toMatchObject({ approach: "unsure", limitReached: false, last: { channel: "EMAIL", unsure: true } });
    expect(await offer("LOYAL", tomorrow)).toEqual({ blocked: "unsure" });
  });

  it("sends once when a person and the schedule press at the same time", async () => {
    await Promise.all([1, 2, 3].map(() => runRemindersFor(db, seller, NOW, memoryOutbox(), URL_)));
    for (const code of ["LOYAL", "LATE", "NEW"]) expect(await messages(code)).toHaveLength(1);
  });

  it("checks again at the moment of sending: a date given while the run is under way stops that buyer's message", async () => {
    await db.query("update buyers set pay_token = 'token-' || lower(buyer_code)");
    const bills = { loyal: [await billId("LOYAL1")], late: [await billId("LATE1"), await billId("LATE2")], new: [await billId("NEW1")] };
    let first = "", promise: Promise<unknown> | undefined;
    const box = memoryOutbox();
    // While the first message goes out, the other two buyers give a date.
    await send(NOW, { name: box.name, send: async (m) => {
      if (!first) {
        first = m.body.match(/\/b\/token-(\w+)/)![1]!;
        promise = Promise.all(Object.entries(bills).filter(([k]) => k !== first).map(([k, b]) => makePromise(db, `token-${k}`, b, "2026-12-30", NOW)));
      }
      return box.send(m);
    } });
    await promise;
    expect(box.sent).toHaveLength(1);
  });

  it("shows the advice on planned reminders before they go out, and on nothing that was already sent", async () => {
    await send(NOW);
    const planned = (await listDeliveries(db, seller, NOW, { group: "scheduled" })).items;
    expect(planned.length).toBeGreaterThan(0);
    expect(planned.every((d) => d.advice?.contacts === 1)).toBe(true);
    expect((await listDeliveries(db, seller, NOW)).items.map((d) => d.advice)).toEqual([null, null, null]);
  });
});

describe("M109 contact checks", () => {
  it("holds unverified proof, keeping eligible bills separate and the balance intact", async () => {
    await task("LATE1");
    await task("LATE2");
    await db.query(`insert into payment_proofs (seller_id,buyer_id,invoice_ids,method,amount_paise,paid_on,mime,digest,content,sent_at)
      select seller_id,buyer_id,array[id],'bank',10000,$1,'image/png','demo','demo',$2 from invoices where invoice_number='LATE1'`, [TODAY, NOW]);
    const a = await advice("LATE");
    expect(a.holds).toContainEqual({ kind: "proof", bill: "LATE1", on: TODAY });
    expect(approachFor(a, ["LATE1"])).toBe("held");
    const draft = text(await offer("LATE"));
    expect(draft).toContain("LATE2");
    expect(draft).not.toContain("LATE1");
    await send(NOW);
    const [message] = await messages("LATE");
    expect(message!.body).toContain("LATE2");
    expect(message!.body).not.toContain("LATE1");
    expect((await db.query("select sum(amount-amount_paid)::int as due from invoices where buyer_id=$1", [await buyerId("LATE")])).rows[0]).toEqual({ due: 2000 });
  });

  it("rechecks quiet hours, channel-specific stops and consent before handoff", async () => {
    await task("LOYAL1");
    await db.query("update sellers set rules_approved_at=null where id=$1", [seller]);
    expect(await offer("LOYAL")).toEqual({ blocked: "paused" });
    expect((await advice("LOYAL")).callAllowed).toBe(false);
    await db.query("update sellers set rules_approved_at=$2 where id=$1", [seller, NOW]);
    expect(await offer("LOYAL", ist(TODAY+"T19:00:00"))).toEqual({ blocked: "hours" });
    expect(await offer("LOYAL")).toHaveProperty("url");
    await db.query("update buyers set voice_stopped=true where buyer_code='LOYAL'");
    expect(await advice("LOYAL")).toMatchObject({ voiceStopped: true, whatsappOptIn: true, callAllowed: false });
    expect(await offer("LOYAL")).toHaveProperty("url");
    await setBuyerContactPreference(db, seller, "LOYAL", { whatsappOptIn: false }, "test");
    expect(await offer("LOYAL")).toEqual({ blocked: "no_consent" });
    await setBuyerContactPreference(db, seller, "LOYAL", { optedOut: true }, "test");
    expect(await offer("LOYAL")).toEqual({ blocked: "opted_out" });
    await send(NOW);
    expect(await messages("LOYAL")).toEqual([]);
  });

  it("lets the owner return a call the buyer asked for after today's reminder, but not at night or after a stop", async () => {
    await send(NOW);
    const later = ist(TODAY+"T15:00:00");
    expect(await advice("LATE", later)).toMatchObject({ limitReached: true, callAllowed: false });
    await db.query(`insert into voice_calls (invoice_id,consent_phone,language,scheduled_at,created_at,delivery,state,outcome,attempted_at)
      select i.id,b.phone,'en',$1,$1,'simulated','closed','callback',$1 from invoices i join buyers b on b.id=i.buyer_id where invoice_number='LATE1'`, [ist(TODAY+"T14:00:00")]);
    expect(await advice("LATE", later)).toMatchObject({ approach: "reply", limitReached: true, callAllowed: true });
    expect((await advice("LATE", ist(TODAY+"T20:00:00"))).callAllowed).toBe(false);
    await db.query("update buyers set voice_stopped=true where buyer_code='LATE'");
    expect((await advice("LATE", later)).callAllowed).toBe(false);
  });
});
