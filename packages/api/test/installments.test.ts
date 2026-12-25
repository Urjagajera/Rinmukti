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
  type Db,
} from "@rinmukti/db";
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
