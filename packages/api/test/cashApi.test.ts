import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { DEMO_SELLER } from "@rinmukti/seed";
import { fromPglite, migrate, mockGateway, setOwnerPin, upsertSeller, verifyAuditLog, type CashView, type Db } from "@rinmukti/db";
import { createApp } from "../src/app";

// One database: each step continues from the one before.
let now = new Date("2026-12-21T11:00:00+05:30");
let db: Db;
let app: ReturnType<typeof createApp>;
let sellerId: number;
let token = "";
let otherToken = "";
const json = (body: unknown, t = token) => ({ method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", authorization: `Bearer ${t}` } });
const post = (path: string, body: unknown = {}, t = token) => app.request(`/api/owner${path}`, json(body, t));
const cash = async (t = token) => (await (await app.request("/api/owner/cash", { headers: { authorization: `Bearer ${t}` } })).json()) as CashView;

beforeAll(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  sellerId = await upsertSeller(db, DEMO_SELLER);
  await setOwnerPin(db, sellerId, "2468");
  await setOwnerPin(db, await upsertSeller(db, { ...DEMO_SELLER, code: "OTHER", udyamNumber: "UDYAM-DEMO-0000002" }), "1357");
  app = createApp({ db, authSecret: new TextEncoder().encode("x".repeat(32)), gateway: mockGateway({ publicBaseUrl: "http://test" }), now: () => now });
  const login = async (code: string, pin: string) => ((await (await app.request("/api/owner/login", json({ code, pin }))).json()) as { token: string }).token;
  token = await login("TAPI", "2468");
  otherToken = await login("OTHER", "1357");
  await db.query("insert into buyers (seller_id, buyer_code, name) values ($1, 'OM', 'Om Textiles')", [sellerId]);
  await db.query(
    `insert into invoices (seller_id, buyer_id, invoice_number, invoice_date, acceptance_date, due_date, amount, status, expected_pay_date, late_band)
     select $1, id, 'A1', '2026-11-01', '2026-11-01', '2026-12-01', 50000, 'open', '2026-12-21', 'HIGH' from buyers where buyer_code = 'OM'`, [sellerId]);
});

describe("cash ahead", () => {
  it("has no forecast until a balance is typed, then warns with the day, the gap and whom to call", async () => {
    expect(await cash()).toEqual({ balance: null, outgoings: [], forecast: null });
    expect((await post("/cash/outgoings", { name: "Wages", amount: "80,000", firstDue: "2026-12-26", repeats: "monthly" })).status).toBe(200);
    expect((await post("/cash/balance", { balance: "₹ 50,000" })).status).toBe(200);
    const withoutPhone = await cash();
    expect(withoutPhone.forecast?.call?.buyers).toEqual([]);
    await db.query("update buyers set phone = '+919876543210' where seller_id = $1 and buyer_code = 'OM'", [sellerId]);
    const v = await cash();
    expect(v.forecast?.expected).toEqual(withoutPhone.forecast?.expected);
    expect(v.outgoings).toMatchObject([{ name: "Wages", amount: 80000, nextDue: "2026-12-26" }]);
    expect(v.forecast).toMatchObject({
      level: "short", startBalance: 50000, expected: { shortOn: "2026-12-26", gap: 110000 }, notCounted: { bills: 1, amount: 50000 },
      call: { by: "2026-12-26", buyers: [{ buyerCode: "OM", amount: 50000, bills: 1 }], enough: false },
    });
  });

  it("explains typing mistakes and saves nothing", async () => {
    for (const [path, body, m] of [
      ["/cash/balance", { balance: "lots" }, "Enter an amount"],
      ["/cash/outgoings", { name: "Rent", amount: "0", firstDue: "2026-12-26", repeats: "once" }, "Enter the amount"],
      ["/cash/outgoings", { name: "Rent", amount: "5", firstDue: "2026-12-20", repeats: "once" }, "today or a later date"],
      ["/cash/outgoings", { name: "Rent", amount: "5", firstDue: "2027-02-31", repeats: "once" }, "Choose the date"],
      ["/cash/outgoings", { name: " ", amount: "5", firstDue: "2026-12-26", repeats: "once" }, "what the payment is for"],
    ] as const) {
      const r = await post(path, body);
      expect(r.status).toBe(400);
      expect(((await r.json()) as { message: string }).message).toContain(m);
    }
    expect((await cash()).outgoings).toHaveLength(1);
  });

  it("adds an online payment that arrives later the same day, and carries the balance to the next days", async () => {
    const add = (ref: string, source: string, on: string) => db.query(
      `insert into invoice_payments (invoice_id, source, external_ref, amount, paid_on, created_at)
       select id, $2::invoice_payment_source, $1, 10000, $3, now() + interval '1 minute' from invoices where invoice_number = 'A1'`, [ref, source, on]);
    await add("g1", "gateway", "2026-12-21");
    await add("b1", "books_import", "2026-12-21"); // the owner's typed balance may already include it
    expect((await cash()).forecast!.startBalance).toBe(60000);
    await post("/cash/outgoings", { name: "Tea", amount: "500", firstDue: "2026-12-21", repeats: "weekly" });
    const today = (await cash()).forecast!;
    expect(today.startBalance).toBe(60000);
    expect(today.days[0]!.expected).toBe(59500);
    now = new Date("2026-12-29T11:00:00+05:30");
    const v = await cash(); // wages 26 Dec, tea 21 and 28 Dec have gone out since
    expect(v.forecast!.startBalance).toBe(60000 - 80000 - 1000);
    expect(v.balance).toMatchObject({ age: 8, askAgain: true });
  });

  it("paid early: comes off the balance once and the next one is a month later", async () => {
    await post("/cash/balance", { balance: "2,00,000" });
    const wages = (await cash()).outgoings.find((o) => o.name === "Wages")!;
    expect(wages.nextDue).toBe("2027-01-26");
    expect((await post(`/cash/outgoings/${wages.id}/paid`)).status).toBe(200);
    const v = await cash();
    expect(v.forecast!.startBalance).toBe(120000);
    expect(v.outgoings.find((o) => o.name === "Wages")!.nextDue).toBe("2027-02-26");
  });

  it("another business sees and changes nothing; removing works; the log is intact and has no amounts", async () => {
    const id = (await cash()).outgoings[0]!.id;
    expect((await cash(otherToken)).outgoings).toEqual([]);
    expect((await post(`/cash/outgoings/${id}/remove`, {}, otherToken)).status).toBe(404);
    expect((await post(`/cash/outgoings/${id}/paid`, {}, otherToken)).status).toBe(404);
    expect((await post(`/cash/outgoings/${id}/remove`)).status).toBe(200);
    expect((await cash()).outgoings).toHaveLength(1);
    expect((await app.request("/api/owner/cash")).status).toBe(401);
    expect((await verifyAuditLog(db)).ok).toBe(true);
    const log = JSON.stringify((await db.query("select payload from audit_log where action like 'cash.%'")).rows);
    expect(log).not.toMatch(/80000|200000|120000/);
  });
});
