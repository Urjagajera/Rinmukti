import { PGlite } from "@electric-sql/pglite";
import { beforeAll, afterAll, it, expect } from "vitest";
import { fromPglite, getCashView, getReceivables, migrate, upsertSeller, setOwnerPin, mockGateway, verifyAuditLog, type Db } from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src";
let db: Db, app: ReturnType<typeof createApp>, auth: string, foreign: string;
const post = (path: string, body: object, authorization: string) =>
  app.request("/api/owner/" + path, {
    method: "POST",
    headers: { authorization, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const get = async (authorization: string) =>
  (await (await app.request("/api/owner/credit", { headers: { authorization } })).json()) as {
    buyers: Record<string, unknown>[];
  };
beforeAll(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  const seller = await upsertSeller(db, DEMO_SELLER);
  const other = await upsertSeller(db, {
    ...DEMO_SELLER,
    code: "OTHER",
    udyamNumber: "UDYAM-DEMO-0000002",
    gstin: undefined,
  });
  for (const id of [seller, other]) await setOwnerPin(db, id, "2468", "Owner");
  const buyer = (
    await db.query<{ id: number }>(
      `insert into buyers(seller_id,buyer_code,name,city,phone) values ($1,'TEST','Alpha','Surat','+910000000000') returning id`,
      [seller],
    )
  ).rows[0]!.id;
  const add = async (n: string, status: string, paid: number, due: string, date: string | null, disputed = false) =>
    (
      await db.query<{ id: number }>(
        `insert into invoices(seller_id,buyer_id,invoice_number,invoice_date,acceptance_date,due_date,amount,amount_paid,status,paid_on,disputed_in_past) values ($1,$2,$3,'2026-01-01','2026-01-01',$4,1000,$5,$6,$7,$8) returning id`,
        [seller, buyer, n, due, paid, status, date, disputed],
      )
    ).rows[0]!.id;
  for (const n of ["A", "B", "C"]) await add(n, "paid", 1000, "2026-12-10", "2026-12-09");
  await add("D", "paid", 1000, "2026-09-01", "2026-12-10", true);
  await add("E", "paid", 1000, "2026-02-01", "2026-02-20");
  await add("F", "paid", 1000, "2026-08-01", "2026-12-30");
  const part = await add("G", "part_paid", 750, "2026-12-15", null);
  await add("H", "disputed", 0, "2026-02-01", null);
  await add("I", "written_off", 0, "2026-01-01", null);
  await add("J", "open", 0, "2026-12-17", null);
  for (const date of ["2026-12-16", "2026-12-16", "2026-04-01"])
    await db.query(
      `insert into invoice_promises(seller_id,buyer_id,invoice_id,promised_on,status,made_at)values($1,$2,$3,$4,'broken','2026-02-01')`,
      [seller, buyer, part, date],
    );
  app = createApp({
    db,
    authSecret: new TextEncoder().encode("x".repeat(32)),
    gateway: mockGateway({ publicBaseUrl: "http://test" }),
    now: () => new Date("2026-12-17T11:00:00+05:30"),
  });
  const login = async (code: string) =>
    "Bearer " + ((await (await post("login", { code, pin: "2468" }, "")).json()) as { token: string }).token;
  auth = await login(DEMO_SELLER.code);
  foreign = await login("OTHER");
});
afterAll(async () => {
  await db.close();
});
it("scopes buyer data, distinguishes overdue exposure from dispute holds, and deduplicates missed dates", async () => {
  expect((await app.request("/api/owner/credit")).status).toBe(401);
  expect((await get(foreign)).buyers).toHaveLength(0);
  const b = (await get(auth)).buyers[0]!;
  expect(b.history).toHaveLength(3);
  expect(b).toMatchObject({
    outstanding: 225000,
    overdue: 125000,
    disputed: 100000,
    oldestDays: 2,
    score: 88,
    brokenDates: 1,
    suggested: 100000,
    available: 0,
  });
});
it("validates, persists and audits manual limits, including zero and reset", async () => {
  const path = "credit/TEST";
  expect((await post(path, { limitPaise: 1 }, foreign)).status).toBe(409);
  for (const limitPaise of [-1, 1.5, "50"]) expect((await post(path, { limitPaise }, auth)).status).toBe(400);
  for (const limitPaise of [500000, 0, null]) {
    expect((await post(path, { limitPaise }, auth)).status).toBe(200);
    expect((await get(auth)).buyers[0]?.ownerLimit).toBe(limitPaise);
  }
  expect((await db.query("select seq from audit_log where action='buyer.credit_limit'")).rows).toHaveLength(3);
  expect((await verifyAuditLog(db)).ok).toBe(true);
});

const order = async (query: Record<string, string>, as = auth, code = "TEST") => {
  const r = await app.request(`/api/owner/credit/${code}/order?${new URLSearchParams(query)}`, { headers: as ? { authorization: as } : {} });
  return { status: r.status, body: (await r.json()) as any };
};
const terms = { order: "1,00,000", advance: "₹80,000", advanceOn: "2026-12-20", cost: "60000", costOn: "2026-12-21", restOn: "2027-01-05" };

it("previews an order against the credit limit and the owner's cash, and saves nothing", async () => {
  await post("credit/TEST", { limitPaise: 2225000 }, auth); // 2,250 is owed already, so 20,000 is left
  // The credit answer does not need a bank balance.
  expect((await order(terms)).body).toMatchObject({ ready: false, reason: "no_balance" });
  const seller = (await db.query<{ id: number }>("select id::int from sellers where code = $1", [DEMO_SELLER.code])).rows[0]!.id;
  await db.query("insert into cash_balances (seller_id, balance, as_of) values ($1, 30000, '2026-12-17')", [seller]);
  const everything = async () => JSON.stringify([(await db.query("select (select count(*) from audit_log) a, (select count(*) from invoices) i, (select count(*) from invoice_payments) p, (select count(*) from reminder_messages) reminders, (select credit_limit_paise from buyers where buyer_code = 'TEST') l")).rows, await getCashView(db, seller, "2026-12-17")]);
  const before = await everything();

  const good = (await order(terms)).body;
  expect(good).toMatchObject({ ready: true, verdict: "fine", limit: { need: 8000000, over: 0 }, offer: { gap: 0 }, noOutgoings: true, oldBalance: null, slowest: null, lateOn: "2027-01-20" });
  const inferred = (await order({ ...terms, advanceOn: "" })).body;
  expect(inferred.terms.advanceOn).toBe("2026-12-20");
  expect(inferred.offer).toEqual(good.offer);
  expect((await order({ ...terms, restOn: "2027-03-17" })).status).toBe(200);
  expect((await order({ ...terms, restOn: "2027-03-18" })).status).toBe(409);
  expect((await order({ ...terms, advanceOn: "", restOn: "2026-12-18" })).status).toBe(409);
  expect((await order({ ...terms, advanceOn: "2026-12-17", restOn: "2026-12-18" })).status).toBe(200);
  expect((await order({ ...terms, advance: "100000", advanceOn: "2026-12-17", restOn: "2026-12-17" })).status).toBe(200);
  const none = (await order({ ...terms, advance: "", advanceOn: "" })).body;
  expect(none).toMatchObject({ verdict: "ask", credit: { shortOn: "2026-12-21", paying: ["this order’s cost"] }, ask: { paise: 8000000, on: "2026-12-20", result: { gap: 0 } } });
  expect((await order({ ...terms, advanceOn: "2026-12-28" })).body).toMatchObject({ verdict: "ask", limit: { over: 0 }, offer: { shortOn: "2026-12-21" }, ask: { on: "2026-12-20" } });

  for (const bad of [{ order: "0" }, { order: "abc" }, { cost: "" }, { cost: "-1" }, { advance: "100001" }, { costOn: "" }, { restOn: "" }, { costOn: "2026-12-16" }, { restOn: "2027-04-17" }, { restOn: "2026-02-30" }, { advanceOn: "2027-01-06" }])
    expect([bad, (await order({ ...terms, ...bad })).status]).toEqual([bad, 409]);
  expect(await everything()).toBe(before);
  // Nobody else's buyer, and nobody without a sign-in.
  expect((await order(terms, foreign)).status).toBe(409);
  expect((await order(terms, "")).status).toBe(401);
});

it("counts only the unpaid remainder as overdue from the day after the due date", async () => {
  const seller = (await db.query<{ id: number }>("select id::int from sellers where code = $1", [DEMO_SELLER.code])).rows[0]!.id;
  const due = (date: string) => getReceivables(db, seller, date, { due: "overdue" });
  // H is disputed but outstanding. G has ₹250 left due on the 15th. J is due on the 17th.
  // Fully settled bills A–F and written-off I never enter these totals.
  for (const [date, bills, outstanding] of [
    ["2026-12-15", 1, 1000], ["2026-12-16", 2, 1250], ["2026-12-17", 2, 1250], ["2026-12-18", 3, 2250],
  ] as const) {
    const result = await due(date);
    expect(result.matched).toEqual({ bills, outstanding });
    expect(result.summary.overdue).toBe(outstanding);
  }
});
