import { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { DEMO_SELLER, generateInvoices, invoicesToCsv } from "@rinmukti/seed";
import {
  dispatchReminders, fromPglite, getOwnerOverview, getOwnerTasks, getReceivables, ingestInvoiceCsv, makePromise, memoryOutbox,
  migrate, scoreOpenInvoices, settlePromises, upsertSeller, verifyAuditLog, type Db,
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
