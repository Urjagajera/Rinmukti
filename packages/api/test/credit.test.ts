import { PGlite } from "@electric-sql/pglite";
import { beforeAll, afterAll, it, expect } from "vitest";
import { fromPglite, migrate, upsertSeller, setOwnerPin, mockGateway, verifyAuditLog, type Db } from "@rinmukti/db";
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
