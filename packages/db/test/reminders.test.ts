import { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { normaliseInvoiceNumber } from "@rinmukti/core";
import { DEMO_SELLER, generateInvoices, invoicesToCsv } from "@rinmukti/seed";
import {
  dispatchReminders,
  fromPglite,
  getOwnerTasks,
  contactAdvice, getTaskWhatsAppOffers,
  ingestInvoiceCsv,
  memoryOutbox,
  migrate,
  planInvoiceReminders,
  recordLinkOpened,
  scoreOpenInvoices,
  setBuyerContactPreference,
  upsertSeller,
  type Db,
} from "../src";

const ASOF = "2026-12-17"; // a Thursday
const ist = (s: string) => new Date(`${s}+05:30`);
const data = generateInvoices(40, 42, ASOF);
const csv = invoicesToCsv(data.rows);
const base = { baseUrl: "https://demo.example.com" };

let db: Db;
let sellerId: number;
beforeEach(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  sellerId = await upsertSeller(db, DEMO_SELLER);
  await ingestInvoiceCsv(db, sellerId, "a.csv", csv, ASOF);
});

const n = async (sql: string, params: unknown[] = []) =>
  (await db.query<{ n: number }>(`select count(*)::int as n from ${sql}`, params)).rows[0]!.n;

describe("reminder plan", () => {
  it("plans steps for every open invoice on intake and never duplicates on replanning", async () => {
    const planned = await n("invoice_reminders where status = 'planned'");
    expect(planned).toBeGreaterThan(0);
    expect(await n("invoices i where i.status <> 'paid' and not exists (select 1 from invoice_reminders r where r.invoice_id = i.id)")).toBe(0);
    const again = await db.transaction((tx) => planInvoiceReminders(tx, sellerId));
    expect(again).toEqual({ planned: 0, cancelled: 0 });
    expect(await n("invoice_reminders where status = 'planned'")).toBe(planned);
  });

  it("cancels the plan when an invoice is paid", async () => {
    const open = data.rows.find((r) => !r.paid_on && r.amount_paid === "0")!;
    const id = (await db.query<{ id: number }>("select id from invoices where invoice_number = $1", [normaliseInvoiceNumber(open.invoice_number)])).rows[0]!.id;
    expect(await n("invoice_reminders where invoice_id = $1 and status = 'planned'", [id])).toBeGreaterThan(0);
    await ingestInvoiceCsv(db, sellerId, "paid.csv", invoicesToCsv([{ ...open, amount_paid: open.amount, paid_on: ASOF }]), ASOF);
    expect(await n("invoice_reminders where invoice_id = $1 and status = 'planned'", [id])).toBe(0);
  });
});

describe("dispatch", () => {
  it("defers before business hours, then sends one message per buyer, and nothing twice", async () => {
    const early = await dispatchReminders(db, sellerId, ist("2026-12-17T08:30:00"), memoryOutbox(), base);
    expect(early.messagesSent).toBe(0);
    expect(early.deferred.length).toBeGreaterThan(0);
    expect(early.deferred.every((d) => d.nextAllowedAt === ist("2026-12-17T10:00:00").toISOString())).toBe(true);
    expect(early.ownerTasks).toBeGreaterThan(0);

    const outbox = memoryOutbox();
    const r = await dispatchReminders(db, sellerId, ist("2026-12-17T11:00:00"), outbox, base);
    expect(r.messagesSent).toBe(early.deferred.length);
    expect(outbox.sent).toHaveLength(r.messagesSent);
    expect(await n("(select buyer_id from reminder_messages group by buyer_id having count(*) > 1) x")).toBe(0);
    expect(outbox.sent.every((m) => /https:\/\/demo\.example\.com\/b\/\S+/.test(m.body))).toBe(true);
    expect(await n("invoice_reminders where status = 'sent' and message_id is null")).toBe(0);
    expect(await n("audit_log where action = 'reminder.sent'")).toBe(r.messagesSent);

    const rerun = await dispatchReminders(db, sellerId, ist("2026-12-17T15:00:00"), memoryOutbox(), base);
    expect(rerun.messagesSent).toBe(0);
  });

  it("respects opt-out and holds disputed invoices", async () => {
    const early = await dispatchReminders(db, sellerId, ist("2026-12-17T08:30:00"), memoryOutbox(), base);
    const [optOutBuyer, disputeBuyer] = early.deferred.map((d) => d.buyerId);
    const code = (await db.query<{ buyer_code: string }>("select buyer_code from buyers where id = $1", [optOutBuyer])).rows[0]!.buyer_code;
    await setBuyerContactPreference(db, sellerId, code, { optedOut: true }, "test");
    await db.query("update invoices set status = 'disputed' where buyer_id = $1 and status <> 'paid'", [disputeBuyer]);

    const r = await dispatchReminders(db, sellerId, ist("2026-12-17T11:00:00"), memoryOutbox(), base);
    expect(r.blocked.some((b) => b.rule === "BUYER_OPTED_OUT")).toBe(true);
    expect(r.blocked.some((b) => b.rule === "DISPUTE_HOLD")).toBe(true);
    expect(await n("reminder_messages where buyer_id = any($1::bigint[])", [[optOutBuyer, disputeBuyer]])).toBe(0);
    expect(r.messagesSent).toBe(early.deferred.length - 2);
  });

  it("sends the legal notice when an ordinary reminder for the same bill falls on the same day, in whichever order they were planned", async () => {
    // One open bill each from six buyers who can be contacted, with nothing else due.
    const bills = (await db.query<{ id: number }>(
      `select min(i.id)::int as id from invoices i join buyers b on b.id = i.buyer_id
        where i.status = 'open' and i.msmed_applies and b.phone is not null group by i.buyer_id order by 1 limit 6`)).rows;
    expect(bills).toHaveLength(6);
    await db.query("update invoice_reminders set status = 'cancelled' where status = 'planned'");
    await db.query("delete from invoice_reminders where invoice_id = any($1::bigint[])", [bills.map((b) => b.id)]);
    for (const [i, b] of bills.entries()) {
      for (const tone of i % 2 ? ["FIRM", "STATUTORY"] : ["STATUTORY", "FIRM"]) {
        await db.query("insert into invoice_reminders (invoice_id, offset_days, tone, planned_for) values ($1, 3, $2, $3)", [b.id, tone, ASOF]);
      }
    }
    await dispatchReminders(db, sellerId, ist("2026-12-17T11:00:00"), memoryOutbox(), base);
    expect((await db.query<{ tone: string }>("select tone from reminder_messages")).rows.map((m) => m.tone)).toEqual(Array(6).fill("STATUTORY"));
  });

  it("lists escalations as owner tasks for open invoices only", async () => {
    await dispatchReminders(db, sellerId, ist("2026-12-17T11:00:00"), memoryOutbox(), base);
    const tasks = await getOwnerTasks(db, sellerId);
    expect(tasks.length).toBeGreaterThan(0);
    expect(tasks.every((t) => t.outstanding > 0 && t.dueDate < ASOF)).toBe(true);
  });
});

describe("send on WhatsApp", () => {
  it("writes the buyer's overdue invoices and link, and respects consent, stop and disputes", async () => {
    const b = (await db.query<{ id: number; buyer_code: string; phone: string }>(
      `select b.id, b.buyer_code, b.phone from buyers b join invoices i on i.buyer_id = b.id
        where i.status = 'open' and i.due_date < $1::date group by b.id having count(*) >= 2 order by b.id limit 1`, [ASOF])).rows[0]!;
    await db.query("update buyers set preferred_language = 'en', whatsapp_opt_in = true, opted_out_at = null where id = $1", [b.id]);
    const inv = (await db.query<{ id: number; invoice_number: string }>(
      "select id, invoice_number from invoices where buyer_id = $1 and status = 'open' and due_date < $2::date order by id", [b.id, ASOF])).rows;
    await db.query(
      `insert into invoice_reminders (invoice_id, offset_days, tone, planned_for, status, decided_at)
       values ($1, 99, 'ESCALATE', $2, 'owner_action', now())`, [inv[0]!.id, ASOF]);
    await db.query("update invoices set status = 'disputed' where id = $1", [inv[1]!.id]);

    const offer = async () => (await getTaskWhatsAppOffers(db, sellerId, ASOF, base.baseUrl, await contactAdvice(db, sellerId, ist(ASOF+"T11:00:00"), [b.buyer_code]))).get(b.buyer_code)!;
    const o = await offer();
    if (!("url" in o)) throw new Error("expected a link");
    const url = new URL(o.url);
    expect(url.origin + url.pathname).toBe(`https://wa.me/${b.phone.slice(1)}`);
    const text = url.searchParams.get("text")!;
    expect(text).toContain(inv[0]!.invoice_number);
    expect(text).not.toContain(inv[1]!.invoice_number);
    expect(text).toMatch(/https:\/\/demo\.example\.com\/b\/[\w-]{16}/);
    expect(await offer()).toEqual(o); // the same payment link every time
    expect(await n("reminder_messages where buyer_id = $1", [b.id])).toBe(0); // never recorded as sent

    await setBuyerContactPreference(db, sellerId, b.buyer_code, { whatsappOptIn: false }, "test");
    expect(await offer()).toEqual({ blocked: "no_consent" });
    await setBuyerContactPreference(db, sellerId, b.buyer_code, { optedOut: true }, "test");
    expect(await offer()).toEqual({ blocked: "opted_out" });
  });
});

describe("feedback into the late-payment score", () => {
  it("counts reminders the buyer ignored, but not ones whose link was opened", async () => {
    const outbox = memoryOutbox();
    await dispatchReminders(db, sellerId, ist("2026-12-17T11:00:00"), outbox, base);
    const opened = outbox.sent[0]!.body.match(/\/b\/(\S+)/)![1]!;
    const openedBuyer = await recordLinkOpened(db, opened, ist("2026-12-17T12:00:00"));
    expect(openedBuyer).not.toBeNull();

    await db.transaction((tx) => scoreOpenInvoices(tx, sellerId, "2026-12-21"));
    const reasons = await db.query<{ buyer_id: number; factors: string[] }>(
      `select i.buyer_id, array_agg(r->>'factor') as factors
         from invoices i cross join lateral jsonb_array_elements(
           (select s.reasons from invoice_scores s where s.invoice_id = i.id order by s.id desc limit 1)) r
        where i.status <> 'paid' group by i.buyer_id`,
    );
    const ignoredBuyers = (await db.query<{ buyer_id: number }>("select distinct buyer_id from reminder_messages where link_opened_at is null")).rows.map((r) => Number(r.buyer_id));
    const flagged = reasons.rows.filter((r) => r.factors.includes("unresponsive")).map((r) => Number(r.buyer_id));
    expect(flagged.length).toBeGreaterThan(0);
    expect(flagged.every((b) => ignoredBuyers.includes(b))).toBe(true);
    expect(flagged).not.toContain(openedBuyer);
  });
});
