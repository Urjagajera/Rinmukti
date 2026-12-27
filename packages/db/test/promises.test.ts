import { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { DEMO_SELLER, generateInvoices, invoicesToCsv } from "@rinmukti/seed";
import {
  dispatchReminders, fromPglite, getOwnerOverview, getOwnerTasks, getReceivables, ingestInvoiceCsv, makePromise, memoryOutbox,
  migrate, promiseHistory, scoreOpenInvoices, settlePromises, upsertSeller, verifyAuditLog, type Db,
} from "../src";

const ASOF = "2026-12-17"; // a Thursday
const ist = (s: string) => new Date(`${s}+05:30`);
const NOW = ist("2026-12-17T11:00:00");
const csv = invoicesToCsv(generateInvoices(12, 42, ASOF).rows);
const base = { baseUrl: "https://demo.example.com" };
const TOKEN = "promise-token-1";

let db: Db;
let sellerId: number;
let buyerId: number;
let ids: number[]; // two overdue invoices of one buyer, oldest first
beforeEach(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  sellerId = await upsertSeller(db, DEMO_SELLER);
  await ingestInvoiceCsv(db, sellerId, "a.csv", csv, ASOF);
  buyerId = Number((await db.query<{ id: number }>(
    "select buyer_id as id from invoices where status = 'open' group by buyer_id having count(*) >= 2 order by buyer_id limit 1")).rows[0]!.id);
  ids = (await db.query<{ id: number }>("select id from invoices where buyer_id = $1 and status = 'open' order by id limit 2", [buyerId])).rows.map((r) => Number(r.id));
  await db.query("update invoices set status = 'written_off' where buyer_id = $1 and status not in ('paid') and id <> all($2::bigint[])", [buyerId, ids]);
  await db.query("update invoices set due_date = $2::date - 5, invoice_date = $2::date - 40, acceptance_date = $2::date - 40 where id = $1", [ids[0], ASOF]);
  await db.query("update invoices set due_date = $2::date - 2, invoice_date = $2::date - 30, acceptance_date = $2::date - 30 where id = $1", [ids[1], ASOF]);
  await db.query("update buyers set pay_token = $2 where id = $1", [buyerId, TOKEN]);
  await db.transaction((tx) => scoreOpenInvoices(tx, sellerId, ASOF));
});

const one = async <T>(sql: string, p: unknown[] = []) => (await db.query<T>(sql, p)).rows[0]!;
const n = async (sql: string, p: unknown[] = []) => (await one<{ n: number }>(`select count(*)::int as n from ${sql}`, p)).n;
const statuses = async () => (await db.query<{ status: string }>("select status from invoice_promises order by id")).rows.map((r) => r.status);
const messagesTo = (id: number) => n("reminder_messages where buyer_id = $1", [id]);

describe("promising a date", () => {
  it("pauses that buyer's reminders until the date, shows the date, and leaves the due date alone", async () => {
    const due = await one<{ d: string }>("select due_date::text as d from invoices where id = $1", [ids[0]]);
    const r = await makePromise(db, TOKEN, ids, "2026-12-22", NOW);
    expect(r).toEqual({ promisedOn: "2026-12-22", invoiceIds: ids, notYetDue: 0 });
    expect(await one("select due_date::text as d from invoices where id = $1", [ids[0]])).toEqual(due);

    for (const d of ["17", "18", "21", "22"]) await dispatchReminders(db, sellerId, ist(`2026-12-${d}T11:00:00`), memoryOutbox(), base);
    expect(await messagesTo(buyerId)).toBe(0);
    expect(await n("reminder_messages")).toBeGreaterThan(0); // other buyers still hear from us

    const item = (await getReceivables(db, sellerId, ASOF)).items.find((i) => i.invoiceId === ids[0])!;
    expect(item).toMatchObject({ status: "promise_to_pay", promisedOn: "2026-12-22", expectedPayDate: "2026-12-22" });
    expect((await getOwnerOverview(db, sellerId, ASOF)).promises).toMatchObject({ invoices: 2, kept30Days: 0, broken30Days: 0 });
  });

  it("refuses dates out of range, other buyers' invoices, and paid or disputed ones", async () => {
    const no = (p: Promise<unknown>, m: RegExp) => expect(p).rejects.toThrow(m);
    await no(makePromise(db, TOKEN, ids, "2026-12-16", NOW), /within the next 15 days/);
    await no(makePromise(db, TOKEN, ids, "2027-01-02", NOW), /within the next 15 days/);
    await no(makePromise(db, TOKEN, ids, "soon", NOW), /Choose a date/);
    await no(makePromise(db, TOKEN, ids, "2026-02-31", NOW), /Choose a date/);
    await no(makePromise(db, TOKEN, [], "2026-12-20", NOW), /at least one invoice/);
    await no(makePromise(db, "someone-else-0", ids, "2026-12-20", NOW), /not found/);
    const other = Number((await one<{ id: number }>("select id from invoices where buyer_id <> $1 and status = 'open' limit 1", [buyerId])).id);
    await no(makePromise(db, TOKEN, [other], "2026-12-20", NOW), /already paid or under review/);
    await db.query("update invoices set status = 'disputed' where id = $1", [ids[0]]);
    await no(makePromise(db, TOKEN, ids, "2026-12-20", NOW), /under review/);
    expect(await n("invoice_promises")).toBe(0);
  });

  it("leaves out invoices not due by the date, so a promise cannot be missed before the due date", async () => {
    await db.query("update invoices set due_date = '2026-12-25' where id = $1", [ids[1]]);
    expect(await makePromise(db, TOKEN, ids, "2026-12-20", NOW)).toEqual({ promisedOn: "2026-12-20", invoiceIds: [ids[0]], notYetDue: 1 });
    await expect(makePromise(db, TOKEN, [ids[1]!], "2026-12-20", NOW)).rejects.toThrow(/not due until after/);
  });

  it("lets the buyer change the date once, then sends them to the seller", async () => {
    await makePromise(db, TOKEN, ids, "2026-12-19", NOW);
    await makePromise(db, TOKEN, ids, "2026-12-21", NOW);
    expect(await statuses()).toEqual(["replaced", "replaced", "active", "active"]);
    await expect(makePromise(db, TOKEN, ids, "2026-12-23", NOW)).rejects.toThrow(/contact the seller/);
  });
});

describe("the date arrives", () => {
  it("missed: one task for the owner, a higher score with the reason, and reminders start again", async () => {
    const score = async () => Number((await one<{ s: string }>("select late_score::text as s from invoices where id = $1", [ids[0]])).s);
    await makePromise(db, TOKEN, ids, "2026-12-20", NOW);
    await db.transaction((tx) => scoreOpenInvoices(tx, sellerId, "2026-12-20"));
    expect(await statuses()).toEqual(["active", "active"]); // the whole promised day counts
    const before = await score();

    await db.transaction((tx) => scoreOpenInvoices(tx, sellerId, "2026-12-21"));
    expect(await statuses()).toEqual(["broken", "broken"]);
    expect(await n("invoices where id = any($1::bigint[]) and status = 'open'", [ids])).toBe(2);
    const tasks = (await getOwnerTasks(db, sellerId)).filter((t) => t.missedPromise);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ missedPromise: "2026-12-20" });
    expect(await score()).toBeGreaterThan(before);
    const reasons = await one<{ r: Array<{ text: string }> }>("select reasons as r from invoice_scores where invoice_id = $1 order by id desc limit 1", [ids[0]]);
    expect(reasons.r.map((x) => x.text).join()).toContain("1 promised payment date missed recently");

    // Running again changes nothing.
    await db.transaction((tx) => scoreOpenInvoices(tx, sellerId, "2026-12-21"));
    expect((await getOwnerTasks(db, sellerId)).filter((t) => t.missedPromise)).toHaveLength(1);
    expect(await n("audit_log where action = 'promise.broken'")).toBe(2);
    await dispatchReminders(db, sellerId, ist("2026-12-21T11:00:00"), memoryOutbox(), base);
    expect(await messagesTo(buyerId)).toBe(1);
    expect((await verifyAuditLog(db)).ok).toBe(true);
  });

  it("paid by the date: kept, with no task and no mark against the buyer", async () => {
    await makePromise(db, TOKEN, ids, "2026-12-20", NOW);
    await db.query("update invoices set amount_paid = amount, status = 'paid', paid_on = '2026-12-20' where id = any($1::bigint[])", [ids]);
    expect(await db.transaction((tx) => settlePromises(tx, sellerId, "2026-12-22"))).toEqual({ kept: 2, broken: 0 });
    expect((await getOwnerTasks(db, sellerId)).filter((t) => t.missedPromise)).toHaveLength(0);
  });

  it("paid in part only: still missed, and the part payment is remembered", async () => {
    await makePromise(db, TOKEN, [ids[0]!], "2026-12-20", NOW);
    await db.query("update invoices set amount_paid = 100 where id = $1", [ids[0]]);
    await db.transaction((tx) => settlePromises(tx, sellerId, "2026-12-21"));
    expect(await one("select status::text as status from invoices where id = $1", [ids[0]])).toEqual({ status: "part_paid" });
  });
});

describe("M77: how many promised dates were kept", () => {
  const TODAY = "2026-12-28";
  const record = async (today = TODAY, buyer?: number) => (await promiseHistory(db, sellerId, today, buyer)).get(buyerId);
  /** A promise as the settlement leaves it. Only one per bill may be active. */
  const promise = (on: string, status: string, bill = ids[0]!) => db.query(
    `insert into invoice_promises (seller_id, buyer_id, invoice_id, promised_on, status, made_at, decided_at)
     values ($1, $2, $3, $4, $5, $6, $6)`, [sellerId, buyerId, bill, on, status, NOW]);
  const pay = async (bill: number, on: string, rupees: number) => {
    await db.query("insert into invoice_payments (invoice_id, source, external_ref, amount, paid_on) values ($1, 'cash', $2, $3, $4)", [bill, `t:${bill}:${on}`, rupees, on]);
    await db.query(
      `update invoices set amount_paid = amount_paid + $2, status = case when amount_paid + $2 >= amount then 'paid'::invoice_status else 'part_paid' end,
         paid_on = case when amount_paid + $2 >= amount then $3::date end where id = $1`, [bill, rupees, on]);
  };
  beforeEach(() => db.query("update invoices set amount = 1000, amount_paid = 0 where id = any($1::bigint[])", [ids]));

  it("counts kept and missed dates only: 3 of 8, five missed", async () => {
    for (const d of ["10-10", "10-20", "10-30"]) await promise(`2026-${d}`, "kept");
    for (const d of ["11-05", "11-10", "11-15", "11-20", "11-25"]) await promise(`2026-${d}`, "broken");
    await promise("2026-12-01", "replaced");
    await promise("2026-12-02", "cancelled");
    await promise("2026-12-30", "active");
    expect(await record()).toEqual({ settled: 8, kept: 3, missed: 5, unpaid: 5, typicalDelay: null });
  });

  it("has nothing to say without a settled date, and forgets dates older than 90 days, as the score does", async () => {
    expect(await record()).toBeUndefined();
    await promise("2026-09-29", "broken"); // 90 days before
    expect(await record()).toBeUndefined();
    await promise("2026-09-30", "kept");
    expect(await record()).toMatchObject({ settled: 1, kept: 1, missed: 0 });
  });

  it("counts one date once, however many bills it covers, and waits until all of them are settled", async () => {
    await promise("2026-12-20", "kept", ids[0]);
    await promise("2026-12-20", "active", ids[1]);
    expect(await record()).toBeUndefined();
    await db.query("update invoice_promises set status = 'broken' where status = 'active'");
    expect(await record()).toMatchObject({ settled: 1, kept: 0, missed: 1 });
  });

  it("measures the delay only on missed dates paid in full later, and lists the unpaid ones apart", async () => {
    await makePromise(db, TOKEN, [ids[0]!], "2026-12-19", NOW);
    await makePromise(db, TOKEN, [ids[1]!], "2026-12-20", NOW);
    await pay(ids[0]!, "2026-12-18", 400); // part of it in time is still a miss
    // The settlement runs late, and more than once.
    for (let i = 0; i < 3; i++) await db.transaction((tx) => settlePromises(tx, sellerId, "2026-12-23"));
    expect(await record()).toEqual({ settled: 2, kept: 0, missed: 2, unpaid: 2, typicalDelay: null });
    await pay(ids[0]!, "2026-12-24", 600);
    expect(await record()).toEqual({ settled: 2, kept: 0, missed: 2, unpaid: 1, typicalDelay: 5 });
  });

  it("paid in time counts as kept even when the settlement runs days later", async () => {
    await makePromise(db, TOKEN, ids, "2026-12-20", NOW);
    for (const id of ids) await pay(id, "2026-12-20", 1000);
    await db.transaction((tx) => settlePromises(tx, sellerId, "2026-12-27"));
    expect(await record()).toEqual({ settled: 1, kept: 1, missed: 0, unpaid: 0, typicalDelay: null });
  });

  it("does not hold a dispute against the buyer, and never mixes in another business", async () => {
    await makePromise(db, TOKEN, [ids[0]!], "2026-12-20", NOW);
    await db.query("update invoices set status = 'disputed' where id = $1", [ids[0]]);
    await db.transaction((tx) => settlePromises(tx, sellerId, "2026-12-23"));
    expect(await record()).toBeUndefined();
    await promise("2026-12-10", "broken");
    expect((await promiseHistory(db, sellerId + 1, TODAY)).size).toBe(0);
    expect((await promiseHistory(db, sellerId, TODAY, buyerId + 1)).size).toBe(0);
    expect(await record(TODAY, buyerId)).toMatchObject({ settled: 1 });
  });
});
