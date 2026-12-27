import { PGlite } from "@electric-sql/pglite";
import { beforeEach, afterEach, it, expect } from "vitest";
import {
  fromPglite,
  migrate,
  upsertSeller,
  setOwnerPin,
  ingestInvoiceCsv,
  mockGateway,
  splitBalance,
  reviewPlan,
  listPlans,
  runRemindersFor,
  memoryOutbox,
  makePromise,
  promiseHistory,
  getCashView,
  getPlanCash,
  type Db,
} from "@rinmukti/db";
import { DEFAULT_SELLER_SETTINGS } from "@rinmukti/core";
import { DEMO_SELLER, generateInvoices, invoicesToCsv } from "@rinmukti/seed";
import { createApp } from "../src";

const day = "2026-12-17";
const now = new Date(day + "T11:00:00+05:30");
let db: Db, seller: number, invoice: string, app: ReturnType<typeof createApp>, auth: string;
const url = "/b/m21-test-buyer";
const form = (body: Record<string, string>) => ({ method: "POST", body: new URLSearchParams(body) });
const proposal = () => ({
  invoice,
  date1: "2026-12-18",
  date2: "2026-12-25",
  date3: "2027-01-01",
  date4: "2027-01-08",
});
const request = async (fields = proposal()) => app.request(url + "/installments", form(fields));
const review = (id: number, approve: boolean) =>
  app.request("/api/owner/installments/" + id, {
    method: "POST",
    headers: { authorization: auth, "content-type": "application/json" },
    body: JSON.stringify({ approve, note: approve ? "OK" : "Please move the first payment earlier" }),
  });
const current = async () => (await listPlans(db, seller))[0]!;
const page = async () => (await app.request(url)).text();

beforeEach(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  seller = await upsertSeller(db, DEMO_SELLER);
  await setOwnerPin(db, seller, "2468", "Owner");
  await ingestInvoiceCsv(db, seller, "bills.csv", invoicesToCsv(generateInvoices(12, 42, day).rows), day);
  const row = (
    await db.query<{ id: number; buyer_id: number }>(
      "select id,buyer_id from invoices where status='open' order by due_date limit 1",
    )
  ).rows[0]!;
  invoice = String(row.id);
  await db.query("update invoices set amount=200000,amount_paid=0 where id=$1", [invoice]);
  await db.query("update buyers set pay_token='m21-test-buyer',preferred_language='en' where id=$1", [row.buyer_id]);
  app = createApp({
    db,
    authSecret: new TextEncoder().encode("x".repeat(32)),
    gateway: mockGateway({ publicBaseUrl: "http://test" }),
    now: () => now,
  });
  const res = await app.request("/api/owner/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: DEMO_SELLER.code, pin: "2468" }),
  });
  auth = "Bearer " + ((await res.json()) as { token: string }).token;
});
afterEach(async () => {
  await db.close();
});

it("rejects invalid dates, partial inputs, wrong totals and requests from another buyer", async () => {
  const dates = ["2026-12-18", "2026-12-20", "2026-12-22"];
  expect(splitBalance(10000, dates, ["", "", ""], day).map((x) => x.paise)).toEqual([3333, 3333, 3334]);
  expect(splitBalance(10000, dates, ["25.15", "24.85", "50"], day).map((x) => x.paise)).toEqual([2515, 2485, 5000]);
  for (const patch of [
    { date1: day },
    { date1: "2026-02-30" },
    { date1: dates[1]! + "x" },
    { date1: "2026-12-25" },
    { amount1: "20" },
    { amount1: "50000", amount2: "50000", amount3: "50000", amount4: "49999.99" },
    { invoice: "9999999" },
  ]) {
    expect((await request({ ...proposal(), ...patch })).status).toBe(400);
  }
  expect(await listPlans(db, seller)).toHaveLength(0);
});

it("decline and revision, scoped owner approval, no overlapping promises or stale approvals", async () => {
  expect((await request()).status).toBe(303);
  const p = await current();
  expect((await request()).status).toBe(400);
  expect((await app.request("/api/owner/installments")).status).toBe(401);
  await expect(reviewPlan(db, seller + 1, p.id, true, "", now)).rejects.toThrow();
  await expect(makePromise(db, "m21-test-buyer", [Number(invoice)], "2026-12-19", now)).rejects.toThrow();
  expect((await review(p.id, false)).status).toBe(200);
  expect(await page()).toContain("Please move the first payment earlier");
  expect((await request()).status).toBe(303);
  await db.query("update invoices set amount_paid=1 where id=$1", [invoice]);
  expect((await review((await current()).id, true)).status).toBe(409);
});

it("pays four ₹50,000 installments only after confirmation, ignores replays, and closes the plan", async () => {
  expect((await request()).status).toBe(303);
  const p = await current();
  expect((await review(p.id, true)).status).toBe(200);
  expect((await review(p.id, true)).status).toBe(409);
  await expect(makePromise(db, "m21-test-buyer", [Number(invoice)], "2026-12-19", now)).rejects.toThrow();
  for (let k = 0; k < 4; k++) {
    expect(await page()).toContain("Pay installment " + (k + 1));
    const body = { invoice, plan: String(p.id), step: String(k), remaining: "5000000" };
    expect((await app.request(url + "/pay", form({ ...body, remaining: "123" }))).status).toBe(400);
    const pay = await app.request(url + "/pay", form(body));
    const checkout = new URL(pay.headers.get("location")!).pathname;
    expect(await (await app.request(checkout)).text()).toContain("₹50,000.00");
    expect((await current()).paid).toBe(k * 5000000);
    expect((await app.request(checkout + "/pay", { method: "POST" })).status).toBe(303);
    await app.request(checkout + "/replay?mode=same", { method: "POST" });
    expect((await current()).paid).toBe((k + 1) * 5000000);
    expect((await app.request(url + "/pay", form(body))).status).toBe(400);
  }
  expect((await current()).status).toBe("completed");
  expect((await db.query("select status from invoice_promises")).rows[0]?.status).toBe("kept");
});

it("holds reminders then raises exactly one call task after a missed installment across repeated runs", async () => {
  await request();
  await review((await current()).id, true);
  const count = async () =>
    (
      await db.query(
        "select id from invoice_reminders where invoice_id=$1 and status='owner_action' and owner_done_at is null",
        [invoice],
      )
    ).rows.length;
  const run = (date: Date) => runRemindersFor(db, seller, date, memoryOutbox(), "http://test");
  await run(now);
  expect(await count()).toBe(0);
  for (let i = 0; i < 2; i++) await run(new Date(+now + 2 * 86400000));
  expect((await current()).status).toBe("missed");
  expect(await count()).toBe(1);
  expect((await db.query("select status from invoice_promises")).rows[0]?.status).toBe("broken");
});

it("does not erase a missed installment when a late payment arrives before the scheduler", async () => {
  await request();
  const p = await current();
  await review(p.id, true);
  const pay = await app.request(url + "/pay", form({ invoice, plan: String(p.id), step: "0", remaining: "5000000" }));
  const checkout = new URL(pay.headers.get("location")!).pathname;
  const late = createApp({
    db,
    authSecret: new TextEncoder().encode("x".repeat(32)),
    gateway: mockGateway({ publicBaseUrl: "http://test" }),
    now: () => new Date(+now + 2 * 86400000),
  });
  expect((await late.request(checkout + "/pay", { method: "POST" })).status).toBe(303);
  expect(await current()).toMatchObject({ status: "missed", missed: "2026-12-18", paid: 5000000 });
});

const cash = async (id: number, query = "", as = auth) => {
  const r = await app.request(`/api/owner/installments/${id}/cash${query}`, { headers: { authorization: as } });
  return { status: r.status, body: (await r.json()) as any };
};
const facts = async (payrollOn = "2026-12-19") => {
  // Only this bill and one payment, so the figures can be worked out by hand.
  await db.query("update invoices set status = 'disputed' where id <> $1 and status not in ('paid', 'written_off')", [invoice]);
  await db.query("insert into cash_balances (seller_id, balance, as_of) values ($1, 70000, $2)", [seller, day]);
  await db.query("insert into cash_outgoings (seller_id, name, amount, first_due, repeats) values ($1, 'Staff pay', 120000, $2, 'once')", [seller, payrollOn]);
  await db.query("insert into seller_settings (seller_id, key, value, updated_by) values ($1, 'collections_settings', $2, 'test')", [seller, JSON.stringify({ ...DEFAULT_SELLER_SETTINGS.collections, cashWarning: { ...DEFAULT_SELLER_SETTINGS.collections.cashWarning, keepAtLeast: 10000 } })]);
};
const two = { invoice: "", date1: "2026-12-18", amount1: "20000", date2: "2026-12-22", amount2: "180000" };

it("previews a two-payment plan against the owner's cash and changes nothing", async () => {
  await facts();
  await request({ ...two, invoice } as any);
  const p = await current();
  const count = async () => JSON.stringify((await db.query(`select (select count(*) from audit_log) a, (select count(*) from invoice_promises) p, (select count(*) from invoice_reminders where status = 'planned') r,
    (select status from installment_plans) s, (select status::text || amount_paid from invoices where id = $1) i`, [invoice])).rows);
  const [before, forecast] = [await count(), JSON.stringify(await getCashView(db, seller, day))];
  const { status, body } = await cash(p.id);
  expect(status).toBe(200);
  expect(body).toMatchObject({ ready: true, verdict: "ask", need: 6000000, oldBalance: null, noOutgoings: false,
    offer: { shortOn: "2026-12-19", paying: ["Staff pay"], belowZero: 3000000, gap: 4000000 }, revised: { suggested: true, result: { gap: 0 } }, late: { gap: 6000000 } });
  // What the buyer would read says nothing about the owner's cash.
  expect(body.request).toContain("₹60,000");
  expect(body.request).not.toMatch(/Staff|₹(70|10|30|40),000|1,20,000/);
  expect((await cash(p.id, "?first=%E2%82%B930,000&date1=2026-12-18&date2=2026-12-22")).body).toMatchObject({ verdict: "more", revised: { suggested: false }, request: null });
  for (const bad of ["first=abc&date1=2026-12-18&date2=2026-12-22", "first=200000&date1=2026-12-18&date2=2026-12-22", "first=10&date1=2026-12-17&date2=2026-12-22", "first=10&date1=2026-12-18&date2=2027-06-22"])
    expect([bad, (await cash(p.id, "?" + bad)).status]).toEqual([bad, 409]);
  expect(await count()).toBe(before);
  expect(JSON.stringify(await getCashView(db, seller, day))).toBe(forecast);
  expect(await page()).not.toContain("Staff pay");
  expect(JSON.stringify(await listPlans(db, seller))).not.toContain("Staff pay");
});

it("sends the request back to the buyer, who still has to offer the new plan", async () => {
  await facts();
  await request({ ...two, invoice } as any);
  const first = await current();
  const text = (await cash(first.id)).body.request as string;
  await reviewPlan(db, seller, first.id, false, text, now);
  expect(await page()).toContain("₹60,000");
  expect((await cash(first.id)).status).toBe(409); // already reviewed
  await request({ ...two, invoice, amount1: "60000", amount2: "140000" } as any);
  const next = await current();
  expect((await cash(next.id)).body).toMatchObject({ verdict: "enough", revised: null, request: null });
  expect((await review(next.id, true)).status).toBe(200);
  expect((await getCashView(db, seller, day)).comparison!.receipts.map((r) => r.amount)).toEqual([60000, 140000]);
});

it("explains why it cannot compare, and never shows another business's plan", async () => {
  await request();
  const p = await current();
  expect((await cash(p.id)).body).toEqual({ ready: false, reason: "payments" });
  await db.query("update installment_plans set schedule = $1", [JSON.stringify([{ date: "2026-12-18", paise: 10000000 }, { date: "2027-05-18", paise: 10000000 }])]);
  expect((await cash(p.id)).body.reason).toBe("too_far");
  await db.query("update installment_plans set schedule = $1", [JSON.stringify([{ date: "2026-12-18", paise: 10000000 }, { date: "2026-12-22", paise: 10000000 }])]);
  expect((await cash(p.id)).body.reason).toBe("no_balance");
  await db.query("insert into cash_balances (seller_id, balance, as_of) values ($1, 70000, '2026-11-01')", [seller]);
  expect((await cash(p.id)).body).toMatchObject({ ready: true, oldBalance: 46, noOutgoings: true });
  for (const change of ["amount_paid = 1", "status = 'disputed'"]) {
    await db.query("update invoices set " + change + " where id = $1", [invoice]);
    expect((await cash(p.id)).body.reason).toBe("changed");
    await db.query("update invoices set amount_paid = 0, status = 'open' where id = $1", [invoice]);
  }
  const other = await upsertSeller(db, { ...DEMO_SELLER, code: "OTHER", udyamNumber: null });
  await expect(getPlanCash(db, other, p.id, day)).rejects.toThrow("unavailable");
  expect((await app.request(`/api/owner/installments/${p.id}/cash`)).status).toBe(401);
});

it("M77: a plan counts once in the buyer's record, and only the owner sees that record", async () => {
  const at = (d: string) => new Date(d + "T11:00:00+05:30");
  const buyer = Number((await db.query<{ id: number }>("select buyer_id as id from invoices where id=$1", [invoice])).rows[0]!.id);
  const record = async (today: string) => (await promiseHistory(db, seller, today, buyer)).get(buyer);
  const pay = async (on: string, rupees: number) => {
    await db.query("insert into invoice_payments (invoice_id,source,external_ref,amount,paid_on) values ($1,'cash',$2,$3,$4)", [invoice, "m77:" + on, rupees, on]);
    await db.query("update invoices set amount_paid=amount_paid+$2 where id=$1", [invoice, rupees]);
  };
  await request();
  await reviewPlan(db, seller, (await current()).id, true, "", now);
  expect(await record(day)).toBeUndefined(); // still running

  // The first of four payments is missed, then paid three days late. The rest is not due yet.
  await runRemindersFor(db, seller, at("2026-12-19"), memoryOutbox(), "http://test");
  await runRemindersFor(db, seller, at("2026-12-20"), memoryOutbox(), "http://test");
  expect(await record("2026-12-20")).toEqual({ settled: 1, kept: 0, missed: 1, unpaid: 1, typicalDelay: null });
  await pay("2026-12-21", 50000);
  expect(await record("2026-12-21")).toEqual({ settled: 1, kept: 0, missed: 1, unpaid: 0, typicalDelay: 3 });

  // The next request shows the record to the owner, and nothing of it to the buyer.
  await request();
  const plans = (await (await app.request("/api/owner/installments", { headers: { authorization: auth } })).json()) as Array<{ status: string; promises?: unknown }>;
  expect(plans.map((p) => [p.status, p.promises])).toEqual([["pending", { settled: 1, kept: 0, missed: 1, unpaid: 0, typicalDelay: 3 }], ["missed", undefined]]);
  const code = (await db.query<{ code: string }>("select buyer_code as code from buyers where id=$1", [buyer])).rows[0]!.code;
  expect(await (await app.request("/api/owner/buyers/" + code, { headers: { authorization: auth } })).json()).toMatchObject({ promises: { settled: 1, missed: 1 } });
  expect(await page()).not.toMatch(/dates kept|still unpaid|too few/i);
});
