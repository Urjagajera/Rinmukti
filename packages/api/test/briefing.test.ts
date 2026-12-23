import { PGlite } from "@electric-sql/pglite";
import { beforeEach, afterEach, it, expect } from "vitest";
import {
  fromPglite,
  migrate,
  upsertSeller,
  setOwnerPin,
  mockGateway,
  runScheduledBriefings,
  generateBriefing,
  saveCashBalance,
  addOutgoing,
  type Db,
  type BriefingDesk,
  type OwnerOverview,
} from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src";

let db: Db, app: ReturnType<typeof createApp>, seller: number, owner: string, other: string;
const at = new Date("2026-12-22T03:30:00Z");
const day = "2026-12-22";
const api = "/api/owner/briefing";
const post = (path: string, body: unknown, token = owner) =>
  app.request(path, {
    method: "POST",
    headers: { authorization: token, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const get = (token = owner, path = api) => app.request(path, { headers: { authorization: token } });
const desk = async (token = owner) => {
  const result = await get(token);
  expect(result.status).toBe(200);
  expect(result.headers.get("cache-control")).toContain("no-store");
  return (await result.json()) as BriefingDesk;
};
beforeEach(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  seller = await upsertSeller(db, DEMO_SELLER);
  const second = await upsertSeller(db, {
    ...DEMO_SELLER,
    code: "OTHER",
    udyamNumber: "UDYAM-DEMO-0000002",
    gstin: undefined,
  });
  for (const id of [seller, second]) await setOwnerPin(db, id, "2468");
  app = createApp({
    db,
    authSecret: new TextEncoder().encode("x".repeat(32)),
    gateway: mockGateway({ publicBaseUrl: "http://test" }),
    now: () => at,
  });
  const login = async (code: string) =>
    "Bearer " + ((await (await post("/api/owner/login", { code, pin: "2468" }, "")).json()) as { token: string }).token;
  owner = await login(DEMO_SELLER.code);
  other = await login("OTHER");
});
afterEach(() => db.close());
it("matches owner and assistant totals, keeps receipts separate from promises and freezes the first snapshot", async () => {
  const buyer = (
    await db.query<{ id: number }>(
      `insert into buyers(seller_id,buyer_code,name,phone) values($1,'B001','Demo Mills','9876543210') returning id::int`,
      [seller],
    )
  ).rows[0]!.id;
  await db.query(
    `insert into invoices(seller_id,buyer_id,invoice_number,invoice_date,acceptance_date,due_date,amount,amount_paid,status)
 values ($1,$2,'PART','2026-11-01','2026-11-01','2026-12-20',1000,150.25,'part_paid'),
 ($1,$2,'PROM','2026-11-01','2026-11-01','2026-12-22',500,0,'promise_to_pay')`,
    [seller, buyer],
  );
  await db.exec(`insert into invoice_payments(invoice_id,amount,source,external_ref,paid_on)
 select id,125.25,'books_import','a','2026-12-21' from invoices where invoice_number='PART';
 insert into invoice_payments(invoice_id,amount,source,external_ref,paid_on)
 select id,25,'gateway','b','2026-12-22' from invoices where invoice_number='PART';
 insert into invoice_reminders(invoice_id,offset_days,tone,planned_for,status,decided_at)
 select id,10,'ESCALATE','2026-12-22','owner_action',now() from invoices where invoice_number='PART';
 insert into invoice_promises(invoice_id,seller_id,buyer_id,promised_on,made_at)
 select id,seller_id,buyer_id,'2026-12-24',now() from invoices where invoice_number='PROM'`);
  await saveCashBalance(db, seller, 100, day, "test", at);
  await addOutgoing(db, seller, { amount: 120, firstDue: day, repeats: "once", name: "Rent" }, day, "test", at);
  const d = await desk();
  expect(d.history).toEqual([]);
  expect(d.preview).toMatchObject({
    receivedToday: 25,
    receivedYesterday: 125.25,
    received30: 150.25,
    overdue: 849.75,
    outstanding: 1349.75,
    promises: { amount: 500, invoices: 1 },
    openTasks: 1,
    priorities: [{ buyer: "Demo Mills", bill: "PART" }],
    cash: { first: { date: day } },
  });
  expect(d.preview.week.map((x) => x.amount)).toEqual([0, 0, 0, 0, 0, 125.25, 25]);
  const overview = (await (await get(owner, "/api/owner/overview")).json()) as OwnerOverview;
  expect(d.preview.overdue).toBe(overview.summary.overdue);
  expect(d.preview.promises).toEqual(overview.promises);
  expect(d.preview.received30).toBe(overview.received.last30Days);
  expect(await (await post("/api/owner/ask", { question: "How much is overdue?" })).json()).toMatchObject({
    amount: d.preview.overdue,
  });
  expect(await (await post(api + "/generate", {})).json()).toEqual({ result: "created" });
  await db.exec("update invoices set amount_paid=200 where invoice_number='PART'");
  expect(await (await post(api + "/generate", {})).json()).toEqual({ result: "existing" });
  const updated = await desk();
  expect(updated.preview.overdue).toBe(800);
  expect(updated.history).toHaveLength(1);
  expect(updated.history[0]?.summary).toEqual(d.preview);
  const foreign = await desk(other);
  expect(foreign.history).toEqual([]);
  expect(foreign.preview).toMatchObject({ overdue: 0, received30: 0, priorities: [], cash: null });
  expect((await db.query("select 1 from reminder_messages")).rows).toEqual([]);
});
it("uses IST schedule boundaries, catches up on restart, respects opt-out and rejects foreign overrides", async () => {
  expect((await get("")).status).toBe(401);
  expect((await post(api + "/generate", { sellerId: seller }, other)).status).toBe(400);
  const schedule = (time: string, enabled = true) => post(api + "/schedule", { enabled, time });
  expect((await schedule("24:00")).status).toBe(400);
  expect((await desk()).schedule.enabled).toBe(false);
  expect((await runScheduledBriefings(db, at)).created).toBe(0);
  expect((await schedule("09:00")).status).toBe(200);
  expect((await desk(other)).schedule.enabled).toBe(false);
  expect((await runScheduledBriefings(db, new Date(at.getTime() - 1))).created).toBe(0);
  expect((await runScheduledBriefings(db, at)).created).toBe(1);
  expect((await desk()).history[0]?.origin).toBe("scheduled");
  await schedule("00:00");
  expect((await runScheduledBriefings(db, new Date("2026-12-22T18:29:59Z"))).created).toBe(0);
  expect((await runScheduledBriefings(db, new Date("2026-12-22T18:30:00Z"))).created).toBe(1);
  expect((await runScheduledBriefings(db, new Date("2026-12-24T10:00:00Z"))).created).toBe(1);
  await schedule("00:00", false);
  expect((await runScheduledBriefings(db, new Date("2026-12-25T10:00:00Z"))).created).toBe(0);
  expect((await desk()).history.map((h) => h.summary.day)).toEqual(["2026-12-24", "2026-12-23", day]);
});
it("rolls back failed deliveries and deduplicates overlapping manual and scheduled attempts", async () => {
  await post(api + "/schedule", { enabled: true, time: "08:00" });
  await db.exec("alter table owner_briefings add constraint fail_test check(false)");
  expect(await runScheduledBriefings(db, at)).toEqual({ created: 0, failed: 1 });
  await db.exec("alter table owner_briefings drop constraint fail_test");
  const results = await Promise.all([
    generateBriefing(db, seller, at, "manual"),
    generateBriefing(db, seller, at, "scheduled"),
  ]);
  expect(results.sort()).toEqual(["created", "existing"]);
  expect((await desk()).history).toHaveLength(1);
});
