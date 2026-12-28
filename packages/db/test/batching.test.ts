import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { addDays, INVOICE_COLUMNS, planReminders, type RiskBand } from "@rinmukti/core";
import { DEMO_SELLER } from "@rinmukti/seed";
import {
  dispatchReminders, fromPglite, ingestInvoiceCsv, listBuyerChanges, loadSellerSettings, memoryOutbox, migrate, planInvoiceReminders,
  saveSellerSettings, scoreOpenInvoices, upsertSeller, type Db,
} from "../src";

/** M68: scores and reminder plans are saved many bills at a time. The result must be the same as one bill at a time. */
const TODAY = "2026-12-17";

/** Open bills of ten buyers, due from a month ago to a month ahead. */
const register = (bills: number) => [INVOICE_COLUMNS.join(","), ...Array.from({ length: bills }, (_, i) => {
  const due = addDays(TODAY, (i * 7) % 60 - 30);
  const row: Partial<Record<(typeof INVOICE_COLUMNS)[number], string>> = {
    invoice_number: `N${i + 1}`, buyer_code: `B${i % 10}`, buyer_name: `Buyer ${i % 10}`, buyer_phone: `+91000000000${i % 10}`, buyer_city: "Pune",
    invoice_date: addDays(due, -30), due_date: due, amount: String(1000 + i),
  };
  return INVOICE_COLUMNS.map((c) => row[c] ?? "").join(",");
})].join("\n");

/** Counts database calls, inside transactions too. `failAt` breaks the connection at that call. */
function counted(db: Db, failAt = Infinity) {
  const seen = { calls: 0 };
  const wrap = (x: Db): Db => ({
    ...x,
    query: (sql, params) => (++seen.calls >= failAt ? Promise.reject(new Error("connection lost")) : x.query(sql, params)),
    transaction: (fn) => x.transaction((tx) => fn(wrap(tx))),
  });
  return { db: wrap(db), seen };
}

async function business(bills: number) {
  const db = fromPglite(new PGlite());
  await migrate(db);
  const seller = await upsertSeller(db, DEMO_SELLER);
  if (bills) expect((await ingestInvoiceCsv(db, seller, "a.csv", register(bills), TODAY)).invoicesCreated).toBe(bills);
  return { db, seller };
}

type Step = { bill: string; tone: string; offset: number; on: string };
const planned = async (db: Db, seller: number) => (await db.query<Step>(
  `select i.invoice_number as bill, r.tone, r.offset_days as offset, r.planned_for::text as on from invoice_reminders r
     join invoices i on i.id = r.invoice_id where i.seller_id = $1 and r.status = 'planned' order by i.id, r.tone, r.offset_days`, [seller])).rows;
/** What the reminder rule itself says for each open bill, worked out one bill at a time. */
async function expected(db: Db, seller: number): Promise<Step[]> {
  const { schedule } = await loadSellerSettings(db, seller);
  const bills = (await db.query<{ bill: string; due: string; band: RiskBand; msmed: boolean; statutory: string }>(
    `select invoice_number as bill, due_date::text as due, late_band as band, msmed_applies as msmed, statutory_due_date::text as statutory
       from invoices where seller_id = $1 and status not in ('paid', 'written_off') order by id`, [seller])).rows;
  return bills.flatMap((b) => planReminders(b.due, b.band, b.msmed ? b.statutory : null, schedule)
    .map((s) => ({ bill: b.bill, tone: s.tone, offset: s.offsetDays, on: s.date }))
    .sort((x, y) => x.tone.localeCompare(y.tone) || x.offset - y.offset));
}

describe("saving many bills at a time", () => {
  const made = new Map<number, Awaited<ReturnType<typeof business>>>();
  // Around the size of one batch, where a mistake would lose or repeat a bill.
  const SIZES = [0, 1, 249, 250, 251, 501];
  beforeAll(async () => { for (const n of SIZES) made.set(n, await business(n)); }, 60_000);

  it.each(SIZES)("scores and plans every one of %i open bills exactly once", async (n) => {
    const { db, seller } = made.get(n)!;
    const before = (await db.query<{ n: number }>("select count(*)::int as n from invoice_scores")).rows[0]!.n;
    expect(await db.transaction((tx) => scoreOpenInvoices(tx, seller, TODAY))).toBe(n);
    expect((await db.query<{ n: number }>("select count(*)::int as n from invoice_scores")).rows[0]!.n - before).toBe(n);
    const steps = await planned(db, seller);
    expect(steps.length).toBeGreaterThanOrEqual(n);
    expect(steps).toEqual(await expected(db, seller));
    expect(await db.transaction((tx) => planInvoiceReminders(tx, seller))).toEqual({ planned: 0, cancelled: 0 });
  });

  it("asks the database no more often for 250 bills than for one", async () => {
    const calls = async (n: number) => {
      const { db, seller } = made.get(n)!;
      const c = counted(db);
      await c.db.transaction((tx) => scoreOpenInvoices(tx, seller, TODAY));
      return c.seen.calls;
    };
    expect(await calls(250)).toBe(await calls(1));
  });

  it("keeps nothing when the connection is lost halfway", async () => {
    const { db, seller } = made.get(501)!;
    const all = async () => JSON.stringify([
      (await db.query("select id, late_score, scored_at, expected_pay_date from invoices order by id")).rows,
      (await db.query("select count(*) from invoice_scores")).rows,
      (await db.query("select id, status, planned_for from invoice_reminders order by id")).rows,
    ]);
    const whole = counted(db);
    await whole.db.transaction((tx) => scoreOpenInvoices(tx, seller, addDays(TODAY, 1)));
    const before = await all();
    // The last calls save the later batches: the first bills are already written by then.
    for (const failAt of [whole.seen.calls, whole.seen.calls - 3, whole.seen.calls - 8]) {
      await expect(counted(db, failAt).db.transaction((tx) => scoreOpenInvoices(tx, seller, addDays(TODAY, 20)))).rejects.toThrow("connection lost");
      expect(await all()).toBe(before);
    }
  });
});

describe("importing many bills at a time", () => {
  const csv = (rows: Array<Record<string, string>>) => [INVOICE_COLUMNS.join(","), ...rows.map((r) => INVOICE_COLUMNS.map((c) => r[c] ?? "").join(","))].join("\n");
  const row = (n: string, change: Record<string, string> = {}) => ({
    invoice_number: n, buyer_code: "B1", buyer_name: "Buyer 1", buyer_phone: "+910000000001", buyer_city: "Pune", invoice_date: "2026-11-01", due_date: "2026-12-01", amount: "1000", ...change,
  });

  it("asks the database no more often for 250 bills than for one", async () => {
    const calls = async (n: number) => {
      const { db, seller } = await business(0);
      const c = counted(db);
      await ingestInvoiceCsv(c.db, seller, "a.csv", csv(Array.from({ length: n }, (_, i) => row(`N${i}`, { buyer_code: `B${i}`, ...(i % 2 && { paid_on: "2026-12-02", amount_paid: "1000" }) }))), TODAY);
      return c.seen.calls;
    };
    // Two bills are the fewest with one open and one paid.
    expect(await calls(250)).toBe(await calls(2));
  });

  it("reads a buyer's details from all their rows: the last name wins and a blank erases nothing", async () => {
    const { db, seller } = await business(0);
    const buyer = async () => (await db.query("select name, contact_name, phone, email, city, preferred_language from buyers where seller_id = $1", [seller])).rows;
    await ingestInvoiceCsv(db, seller, "a.csv", csv([
      row("N1", { buyer_contact: "Asha", buyer_language: "gu" }), row("N2", { buyer_name: "Buyer One", buyer_email: "one@example.com", buyer_language: "gu" }), row("N3", { buyer_name: "Buyer Uno", buyer_language: "hi" }),
    ]), TODAY);
    const saved = { name: "Buyer Uno", contact_name: "Asha", phone: "+910000000001", email: "one@example.com", city: "Pune", preferred_language: "hi" };
    expect(await buyer()).toEqual([saved]);
    await ingestInvoiceCsv(db, seller, "b.csv", csv([row("N4", { buyer_phone: "+910000000002", buyer_language: "hi" })]), TODAY);
    // M84: a later file never replaces what is saved. It waits for the owner.
    expect(await buyer()).toEqual([saved]);
    expect((await listBuyerChanges(db, seller)).map((c) => [c.field, c.saved, c.value, c.source])).toEqual([["name", "Buyer Uno", "Buyer 1", "b.csv"], ["phone", "+910000000001", "+910000000002", "b.csv"]]);
  });
});

describe("changing the plan of many bills at once", () => {
  it("moves waiting steps, drops steps no longer wanted, and leaves sent ones and other businesses alone", async () => {
    const { db, seller } = await business(40);
    const other = await upsertSeller(db, { ...DEMO_SELLER, code: "OTHER", udyamNumber: "UDYAM-DEMO-0000009" });
    await ingestInvoiceCsv(db, other, "o.csv", register(12), TODAY);
    const theirs = await planned(db, other);
    await dispatchReminders(db, seller, new Date(`${TODAY}T11:00:00+05:30`), memoryOutbox(), { baseUrl: "https://demo.example.com" });
    const sent = async () => (await db.query("select id, invoice_id, tone, offset_days, planned_for::text, status::text, message_id from invoice_reminders where status in ('sent', 'superseded', 'owner_action') order by id")).rows;
    const history = await sent();
    expect(history.length).toBeGreaterThan(5);

    // Every bill gets a different, shorter set of reminders.
    const { schedule } = await loadSellerSettings(db, seller);
    await saveSellerSettings(db, seller, { schedule: { ...schedule, LOW: [{ offsetDays: 24, tone: "FRIENDLY" }], MEDIUM: [{ offsetDays: 25, tone: "FIRM" }], HIGH: [{ offsetDays: 26, tone: "FIRM" }] } }, "test", new Date(`${TODAY}T12:00:00+05:30`));
    await db.query("update invoices set due_date = due_date + 5, late_band = case when id % 3 = 0 then 'LOW' else 'MEDIUM' end where seller_id = $1 and invoice_number <> 'N1'", [seller]);
    await db.query("update invoices set status = 'paid', paid_on = $2, amount_paid = amount where seller_id = $1 and invoice_number = 'N1'", [seller, TODAY]);
    const change = await db.transaction((tx) => planInvoiceReminders(tx, seller));

    const now = await planned(db, seller);
    const done = new Set((history as Array<{ invoice_id: number; tone: string; offset_days: number }>).map((r) => `${r.invoice_id}:${r.tone}:${r.offset_days}`));
    const id = new Map((await db.query<{ id: number; bill: string }>("select id, invoice_number as bill from invoices where seller_id = $1", [seller])).rows.map((r) => [r.bill, r.id]));
    expect(now).toEqual((await expected(db, seller)).filter((s) => !done.has(`${id.get(s.bill)}:${s.tone}:${s.offset}`)));
    expect(now.filter((s) => s.bill === "N1")).toEqual([]);
    expect(change.planned).toBeGreaterThan(20);
    expect(change.cancelled).toBeGreaterThan(20);
    expect(await sent()).toEqual(history);
    expect(await planned(db, other)).toEqual(theirs);
  }, 30_000);
});
