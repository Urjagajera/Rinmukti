import { PGlite } from "@electric-sql/pglite";
import { beforeAll, afterAll, it, expect } from "vitest";
import { askIntent, questions, type Answer } from "@rinmukti/core";
import {
  fromPglite,
  migrate,
  upsertSeller,
  setOwnerPin,
  mockGateway,
  saveCashBalance,
  addOutgoing,
  type Db,
  type OwnerOverview,
} from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src";

let db: Db, app: ReturnType<typeof createApp>, seller: number, owner: string, other: string;
const now = new Date("2026-12-21T19:00:00Z"),
  today = "2026-12-22";
const post = (body: unknown, token = owner, path = "/api/owner/ask") =>
  app.request(path, {
    method: "POST",
    headers: { authorization: token, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const ask = async (question: string, token = owner) => {
  const response = await post({ question }, token);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  return (await response.json()) as Answer;
};
beforeAll(async () => {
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
  const buyer = (
    await db.query<{ id: number }>(
      `insert into buyers(seller_id,buyer_code,name,phone) values($1,'B001','Anil Textiles','9876543210') returning id::int`,
      [seller],
    )
  ).rows[0]!.id;
  await db.query(
    `insert into invoices(seller_id,buyer_id,invoice_number,invoice_date,acceptance_date,due_date,amount,amount_paid,status,expected_pay_date)
 values ($1,$2,'PART','2026-11-01','2026-11-01','2026-12-20',1000,125.25,'part_paid','2026-12-25'),
 ($1,$2,'TODAY','2026-11-01','2026-11-01','2026-12-22',500,0,'open','2026-12-27'),
 ($1,$2,'HOLD','2026-11-01','2026-11-01','2026-12-19',300,0,'disputed',null)`,
    [seller, buyer],
  );
  await db.query(`insert into invoice_payments(invoice_id,amount,source,external_ref,paid_on)
 select id,125.25,'books_import','a','2026-12-21' from invoices where invoice_number='PART'`);
  await db.query(
    `insert into invoice_reminders(invoice_id,offset_days,tone,planned_for,status,decided_at)
 select id,10,'ESCALATE',$1,'owner_action',$2 from invoices order by invoice_number`,
    [today, now],
  );
  app = createApp({
    db,
    authSecret: new TextEncoder().encode("x".repeat(32)),
    gateway: mockGateway({ publicBaseUrl: "http://test" }),
    now: () => now,
  });
  const login = async (code: string) =>
    "Bearer " + ((await (await post({ code, pin: "2468" }, "", "/api/owner/login")).json()) as { token: string }).token;
  owner = await login(DEMO_SELLER.code);
  other = await login("OTHER");
});
afterAll(() => db.close());

it("recognizes every suggestion and rejects unsupported qualifiers", () => {
  for (const [topic, q] of Object.entries(questions)) expect(askIntent(q).topic).toBe(topic);
  expect(askIntent(" WHO  should I call today? ").topic).toBe("calls");
  expect(askIntent("How much is overdue for April?").topic).toBe("unknown");
});
it("uses the authenticated business only and gives explicit no-data answers", async () => {
  expect((await post({ question: "calls" }, "")).status).toBe(401);
  for (const body of [{ question: " " }, { question: "x".repeat(241) }, { sellerId: seller, question: "calls" }])
    expect((await post(body)).status).toBe(400);
  expect(await ask("buyer B001", other)).toMatchObject({ status: "missing", source: { href: "/upload" }, records: [] });
  expect(await ask("Send overdue reminders")).toMatchObject({ status: "unsupported", records: [] });
  expect(await ask("buyer NOTFOUND")).toMatchObject({ status: "missing" });
});
it("keeps an unrelated seller’s invoices out of totals and buyer searches", async () => {
  const second = (await db.query<{ id: number }>("select id::int from sellers where code='OTHER'")).rows[0]!.id;
  await db.query(
    `with b as (insert into buyers(seller_id,buyer_code,name) values($1,'PRIVATE','Private Trading') returning id)
 insert into invoices(seller_id,buyer_id,invoice_number,invoice_date,acceptance_date,due_date,amount)
 select $1,id,'SECRET','2026-12-01','2026-12-01','2026-12-15',98765.43 from b`,
    [second],
  );
  expect((await ask("overdue", other)).amount).toBe(98765.43);
  expect((await ask("buyer PRIVATE")).status).toBe("missing");
  expect((await ask("buyer B001", other)).status).toBe("missing");
  expect(JSON.stringify(await ask("overdue"))).not.toContain("Private Trading");
  expect((await ask(questions.forecast, other)).status).toBe("missing");
});
it("matches the overview to the paise, includes disputes and excludes bills due today from overdue", async () => {
  const o = (await (
    await app.request("/api/owner/overview", { headers: { authorization: owner } })
  ).json()) as OwnerOverview;
  const overdue = await ask(questions.overdue);
  expect(overdue).toMatchObject({ asOf: today, amount: 1174.75, records: [{ href: "/receivables?buyer=B001" }] });
  expect(overdue.amount).toBe(o.summary.overdue);
  expect((await ask(questions.outstanding)).amount).toBe(o.summary.outstanding);
  expect((await ask(questions.forecast)).amount).toBe(o.summary.expectedSoon);
  expect((await ask(questions.received)).amount).toBe(125.25);
  expect((await ask("How much does b001 owe?")).detail).toContain("Limited payment history");
});
it("deduplicates call tasks, respects holds, and never completes a task", async () => {
  const calls = await ask(questions.calls);
  expect(calls.records).toHaveLength(1);
  expect(calls.records[0]?.detail).toContain("PART");
  expect(calls.records[0]?.href).toMatch(/^\/tasks#task-\d+$/);
  expect(JSON.stringify(calls)).not.toContain("9876543210");
  for (const state of [
    "voice_stopped=true",
    "voice_stopped=false,opted_out_at=now()",
    "opted_out_at=null,phone=null",
  ]) {
    await db.exec("update buyers set " + state);
    expect((await ask("calls")).records).toHaveLength(0);
  }
  expect((await db.query("select id from invoice_reminders where owner_done_at is null")).rows).toHaveLength(3);
});
it("distinguishes missing cash inputs from an estimated 30-day gap", async () => {
  expect((await ask(questions.cash)).status).toBe("missing");
  await saveCashBalance(db, seller, 100, today, "test", now);
  await addOutgoing(db, seller, { amount: 120, firstDue: today, repeats: "once", name: "Rent" }, today, "test", now);
  const forecast = await ask(questions.cash);
  expect(forecast.headline).toContain("shortfall");
  expect(forecast.headline).toContain(today);
  expect(forecast.source?.href).toBe("/cash");
});
