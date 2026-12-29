/** M96: the review rules on the made-up trade records of M92. The counts are the ones in docs/features.md (M96). */
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { DEFAULT_SEED, generateSeller } from "../../seed/src/trade";
import { fromPglite, migrate, refreshReviews, setOwnerPin, upsertSeller, type Db } from "../src";

let db: Db;
const group = [1, 2, 3, 4, 5].map((i) => generateSeller(i, "smoke", DEFAULT_SEED));
const sellers: number[] = [], buyers = new Map<string, number>(), habit = new Map<number, string>();

/** The books as they stood at the end of a day: nothing later is visible. */
async function booksOn(day: string) {
  for (const t of ["invoice_payments", "invoice_promises", "invoices"]) await db.query(`delete from ${t}`);
  const bills = group.flatMap((g, s) => g.buyers.flatMap((b) => b.bills.filter((x) => x.issued <= day).map((x) => {
    const events = x.events.filter((e) => e.on <= day), balance = events.at(-1)?.balance ?? x.amount;
    const disputes = events.filter((e) => e.action === "disputed" || e.action === "resolved");
    return { seller: sellers[s], buyer: buyers.get(b.buyer), number: x.invoice, issued: x.issued, due: x.due, amount: x.amount / 100, paid: (x.amount - balance) / 100,
      status: balance === 0 ? "paid" : disputes.at(-1)?.action === "disputed" ? "disputed" : balance < x.amount ? "part_paid" : "open",
      on: balance === 0 ? events.filter((e) => e.allocation).at(-1)!.on : null, disputed: disputes.length > 0, events };
  })));
  await db.query(
    `insert into invoices (seller_id, buyer_id, invoice_number, invoice_date, acceptance_date, due_date, amount, amount_paid, status, paid_on, disputed_in_past)
     select seller, buyer, number, issued, issued, due, amount, paid, status, "on", disputed
       from jsonb_to_recordset($1::jsonb) as r(seller bigint, buyer bigint, number text, issued date, due date, amount numeric, paid numeric, status invoice_status, "on" date, disputed boolean)`, [JSON.stringify(bills)]);
  const money = bills.flatMap((b) => b.events.filter((e) => e.allocation).map((e) => ({ number: b.number, ref: e.payment, amount: e.allocation / 100, on: e.on })));
  await db.query(`insert into invoice_payments (invoice_id, amount, paid_on, source, external_ref) select i.id, r.amount, r."on", 'books_import', r.ref from jsonb_to_recordset($1::jsonb) as r(number text, ref text, amount numeric, "on" date) join invoices i on i.invoice_number = r.number`, [JSON.stringify(money)]);
  const missed = bills.flatMap((b) => b.events.filter((e) => e.action === "broken").map(() => ({ number: b.number, on: b.events.find((e) => e.promisedFor)!.promisedFor })));
  await db.query(`insert into invoice_promises (seller_id, buyer_id, invoice_id, promised_on, status, made_at) select i.seller_id, i.buyer_id, i.id, r."on", 'broken', r."on" from jsonb_to_recordset($1::jsonb) as r(number text, "on" date) join invoices i on i.invoice_number = r.number`, [JSON.stringify(missed)]);
}

beforeAll(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  for (const g of group) {
    const seller = await upsertSeller(db, { code: g.seller, legalName: g.seller, udyamNumber: "UDYAM-SIM-" + g.seller, enterpriseSize: "SMALL", isTrader: false, city: "Surat", state: "Gujarat" });
    await setOwnerPin(db, seller, "2468", "Owner");
    sellers.push(seller);
    for (const b of g.buyers) {
      const id = (await db.query<{ id: number }>("insert into buyers (seller_id, buyer_code, name) values ($1, $2, $2) returning id::int", [seller, b.buyer])).rows[0]!.id;
      buyers.set(b.buyer, id); habit.set(id, b.habit);
    }
  }
}, 60_000);
afterAll(() => db.close());

it("raises slower, growing and repeatedly late buyers, stays quiet about ordinary edits, and never repeats itself", async () => {
  // Every buyer gets a new phone number in March: an ordinary edit.
  await db.query("insert into buyer_changes (buyer_id, field, value, waiting, source, seen_at) select id, 'phone', '+919000000000', false, 'before', '2026-03-01T10:00:00+05:30' from buyers");
  let raised = 0;
  for (const day of ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30", "2026-05-31", "2026-06-30"]) {
    await booksOn(day);
    const at = new Date(day + "T10:00:00+05:30");
    for (const s of sellers) raised += await refreshReviews(db, s, at);
    for (const s of sellers) expect(await refreshReviews(db, s, at)).toBe(0);
  }
  const rows = (await db.query<{ buyer: number; reason: string }>("select buyer_id::int as buyer, reason from buyer_reviews")).rows;
  expect(rows).toHaveLength(raised);
  // By how the made-up buyer behaves: how many of the five were raised at all.
  const buyersRaised = Object.fromEntries([...new Set(habit.values())].map((h) => [h, new Set(rows.filter((r) => habit.get(r.buyer) === h).map((r) => r.buyer)).size]));
  expect(raised).toBe(26); // five owners, six months: less than one a month each
  expect(buyersRaised).toEqual({ late: 1, seasonal: 1, stressed: 2, partial: 1, dispute: 1, broken: 4, new: 0, deteriorating: 2, exposed: 2, reliable: 1 });
  expect(rows.some((r) => r.reason === "contact_then_order")).toBe(false);

  // The same edit, followed by a bill four times the usual one, is raised once for each.
  const large = (await db.query("update invoices i set amount = 4 * (select max(amount) from invoices m where m.buyer_id = i.buyer_id), amount_paid = 0, status = 'open', paid_on = null where id in (select distinct on (seller_id) id from invoices where invoice_date between '2026-03-02' and '2026-03-31' order by seller_id, id) returning id")).rows.length;
  expect(large).toBeGreaterThan(3);
  const at = new Date("2026-04-15T10:00:00+05:30");
  for (const s of sellers) await refreshReviews(db, s, at);
  for (const s of sellers) await refreshReviews(db, s, at);
  expect((await db.query("select 1 from buyer_reviews where reason = 'contact_then_order'")).rows).toHaveLength(large);
}, 120_000);
