import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import {
  dispatchReminders,
  fromPglite,
  ingestInvoiceCsv,
  memoryOutbox,
  migrate,
  mockGateway,
  runScheduledReminders,
  setOwnerPin,
  upsertSeller,
  type Db,
} from "@rinmukti/db";
import { DEMO_SELLER, generateInvoices, invoicesToCsv } from "@rinmukti/seed";
import { createApp } from "../src";

const ASOF = "2026-12-17";
const NOW = new Date("2026-12-17T11:00:00+05:30");
const data = generateInvoices(12, 42, ASOF);

// One database for the file: tests run in order and each leaves what the next one expects.
let db: Db;
let app: ReturnType<typeof createApp>;
let sellerId: number;
let otherSellerId: number;
let token: string;

beforeAll(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  sellerId = await upsertSeller(db, DEMO_SELLER);
  await setOwnerPin(db, sellerId, "2468", "Demo Owner");
  otherSellerId = await upsertSeller(db, { ...DEMO_SELLER, code: "OTHER", udyamNumber: "UDYAM-DEMO-0000002", gstin: undefined });
  await ingestInvoiceCsv(db, sellerId, "a.csv", invoicesToCsv(data.rows), ASOF);
  await dispatchReminders(db, sellerId, NOW, memoryOutbox(), { baseUrl: "http://test" });
  app = createApp({
    db,
    authSecret: new TextEncoder().encode("x".repeat(32)),
    gateway: mockGateway({ publicBaseUrl: "http://test" }),
    now: () => NOW,
  });
});

const json = (body: unknown, auth?: string) => ({
  method: "POST",
  body: JSON.stringify(body),
  headers: { "content-type": "application/json", ...(auth ? { authorization: `Bearer ${auth}` } : {}) },
});
const get = (path: string) => app.request(path, { headers: { authorization: `Bearer ${token}` } });
const post = (path: string, body: unknown) => app.request(path, json(body, token));

describe("owner sign-in", () => {
  it("accepts the seller code and PIN, and nothing else", async () => {
    expect((await app.request("/api/owner/login", json({ code: "TAPI", pin: "1111" }))).status).toBe(401);
    expect((await app.request("/api/owner/login", json({ code: "OTHER", pin: "2468" }))).status).toBe(401); // no PIN set
    const ok = await app.request("/api/owner/login", json({ code: "tapi", pin: "2468" }));
    expect(ok.status).toBe(200);
    token = ((await ok.json()) as { token: string }).token;
    const me = (await (await get("/api/owner/me")).json()) as { code: string; ownerName: string };
    expect(me).toMatchObject({ code: "TAPI", ownerName: "Demo Owner" });
  });

  it("stops PIN guessing after 10 wrong tries, for that business only", async () => {
    const guess = (code: string, pin: string) => app.request("/api/owner/login", json({ code, pin }));
    for (let i = 0; i < 10; i++) expect((await guess("GUESS", "1111")).status).toBe(401);
    expect((await guess("guess", "1111")).status).toBe(429);
    expect((await guess("TAPI", "2468")).status).toBe(200);
  });

  it("refuses requests without a valid owner token", async () => {
    expect((await app.request("/api/owner/overview")).status).toBe(401);
    expect((await app.request("/api/owner/overview", { headers: { authorization: "Bearer not-a-token" } })).status).toBe(401);
  });
});

describe("owner views", () => {
  it("overview figures add up", async () => {
    const o = (await (await get("/api/owner/overview")).json()) as {
      summary: { outstanding: number; overdue: number; openInvoices: number };
      ageing: Array<{ bucket: string; invoices: number; amount: number }>;
      expectedByWeek: Array<{ amount: number }>;
      received: { last30Days: number };
      reminders: { messages7Days: number };
    };
    expect(o.ageing).toHaveLength(5);
    const sum = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100;
    expect(sum(o.ageing.map((a) => a.amount))).toBeCloseTo(o.summary.outstanding, 2);
    expect(sum(o.ageing.map((a) => a.invoices))).toBe(o.summary.openInvoices);
    expect(o.summary.overdue).toBeCloseTo(o.summary.outstanding - o.ageing[0]!.amount, 2);
    expect(o.expectedByWeek).toHaveLength(4);
    // A late bill is late, never also "coming": the weeks can hold at most what is not yet due.
    expect(sum(o.expectedByWeek.map((w) => w.amount))).toBeGreaterThan(0);
    expect(sum(o.expectedByWeek.map((w) => w.amount))).toBeLessThanOrEqual(o.ageing[0]!.amount);
    expect(o.reminders.messages7Days).toBeGreaterThan(0);
    expect(o.received.last30Days).toBeGreaterThanOrEqual(0);
  });

  it("receivables filter by band and buyer", async () => {
    const all = (await (await get("/api/owner/receivables")).json()) as { items: Array<{ band: string; buyerCode: string }> };
    expect(all.items.length).toBeGreaterThan(0);
    const high = (await (await get("/api/owner/receivables?band=high")).json()) as { items: Array<{ band: string }> };
    expect(high.items.every((i) => i.band === "HIGH")).toBe(true);
    const code = all.items[0]!.buyerCode;
    const one = (await (await get(`/api/owner/receivables?buyer=${code}`)).json()) as { items: Array<{ buyerCode: string }> };
    expect(one.items.length).toBeGreaterThan(0);
    expect(one.items.every((i) => i.buyerCode === code)).toBe(true);
    expect((await get("/api/owner/receivables?band=nope")).status).toBe(400);
  });

  it("lists buyers and lets the owner change contact rules, with an audit entry", async () => {
    const { buyers } = (await (await get("/api/owner/buyers")).json()) as { buyers: Array<{ buyerCode: string; optedOut: boolean; whatsappOptIn: boolean }> };
    expect(buyers).toHaveLength(12);
    const b = buyers[0]!;
    expect((await post(`/api/owner/buyers/${b.buyerCode}/contact`, { optedOut: true, whatsappOptIn: true })).status).toBe(200);
    const after = (await (await get("/api/owner/buyers")).json()) as { buyers: Array<{ buyerCode: string; optedOut: boolean; whatsappOptIn: boolean }> };
    expect(after.buyers.find((x) => x.buyerCode === b.buyerCode)).toMatchObject({ optedOut: true, whatsappOptIn: true });
    const audit = await db.query("select 1 from audit_log where action = 'buyer.contact_preference' and actor = 'owner:TAPI'");
    expect(audit.rows).toHaveLength(1);
    expect((await post("/api/owner/buyers/NOSUCH/contact", { optedOut: false })).status).toBe(404);
    expect((await post(`/api/owner/buyers/${b.buyerCode}/contact`, {})).status).toBe(400);
  });

  it("shows payments and reminder messages", async () => {
    const { payments } = (await (await get("/api/owner/payments")).json()) as { payments: Array<{ source: string }> };
    expect(payments.length).toBeGreaterThan(0);
    expect(payments.every((p) => p.source === "books_import" || p.source === "gateway")).toBe(true);
    const { items: messages } = (await (await get("/api/owner/deliveries")).json()) as { items: Array<{ body: string }> };
    expect(messages.length).toBeGreaterThan(0);
    expect(messages[0]!.body).toContain("http://test/b/");
  });
});

describe("cash cycle and reminders now", () => {
  it("measures DSO by month and days late before vs since reminders started", async () => {
    const cc = (await (await get("/api/owner/cash-cycle")).json()) as {
      dsoByMonth: Array<{ asOf: string; dso: number; outstanding: number }>;
      remindersStartedOn: string | null;
      before: { invoicesPaid: number; avgDaysLate: number | null; paidOnTimeShare: number | null };
      since: { invoicesPaid: number };
      viaReminderLink: { payments: number; amount: number };
    };
    expect(cc.dsoByMonth.map((m) => m.asOf)).toEqual([
      "2026-06-30", "2026-07-31", "2026-08-31", "2026-09-30", "2026-10-31", "2026-11-30", ASOF,
    ]);
    const o = (await (await get("/api/owner/overview")).json()) as { summary: { outstanding: number; dso: number } };
    expect(cc.dsoByMonth.at(-1)!.outstanding).toBeCloseTo(o.summary.outstanding, 2); // today matches the overview
    expect(cc.dsoByMonth.at(-1)!.dso).toBeCloseTo(o.summary.dso, 0);
    expect(cc.remindersStartedOn).toBe(ASOF);
    expect(cc.before.invoicesPaid).toBeGreaterThan(0);
    expect(cc.before.avgDaysLate).not.toBeNull();
    expect(cc.viaReminderLink).toEqual({ payments: 0, amount: 0 });
  });

  it("runs due reminders on demand under the same rules (one message per buyer per day)", async () => {
    const r = await post("/api/owner/reminders/run", {});
    expect(r.status).toBe(200);
    const body = (await r.json()) as { messagesSent: number };
    expect(body.messagesSent).toBe(0); // every buyer with a due step was already messaged today at 11:00
    expect((await app.request("/api/owner/reminders/run", { method: "POST" })).status).toBe(401);
    // The scheduled run covers only sellers whose owner has signed up.
    const runs = await runScheduledReminders(db, NOW, memoryOutbox(), "http://test");
    expect(runs.map((x) => x.code)).toEqual(["TAPI"]);
  });
});

describe("owner tasks", () => {
  it("closes a task once, with a note, and only for the owner's own invoices", async () => {
    // An escalation step for one open invoice of each seller.
    const mine = await db.query<{ id: number }>(
      `insert into invoice_reminders (invoice_id, offset_days, tone, planned_for, status, decided_at)
       select id, 99, 'ESCALATE', $2, 'owner_action', now() from invoices
        where seller_id = $1 and status = 'open' order by id limit 1 returning id`,
      [sellerId, ASOF],
    );
    const taskId = Number(mine.rows[0]!.id);
    const { tasks } = (await (await get("/api/owner/tasks")).json()) as { tasks: Array<{ reminderId: number }> };
    expect(tasks.map((t) => t.reminderId)).toContain(taskId);

    expect((await post(`/api/owner/tasks/${taskId}/done`, { note: "x" })).status).toBe(400);
    expect((await post(`/api/owner/tasks/${taskId}/done`, { note: "Called the buyer; pays Friday" })).status).toBe(200);
    expect((await post(`/api/owner/tasks/${taskId}/done`, { note: "again please" })).status).toBe(409);
    const left = (await (await get("/api/owner/tasks")).json()) as { tasks: Array<{ reminderId: number }> };
    expect(left.tasks.map((t) => t.reminderId)).not.toContain(taskId);
    const audit = await db.query("select 1 from audit_log where action = 'owner_task.done' and entity_id = $1", [String(taskId)]);
    expect(audit.rows).toHaveLength(1);

    // Another seller's task is invisible to this owner.
    const buyer = await db.query<{ id: number }>(
      "insert into buyers (seller_id, buyer_code, name, phone, city) values ($1, 'X1', 'Other Buyer', '+919999999999', 'Surat') returning id",
      [otherSellerId],
    );
    await db.query("create temp table copy_inv as select * from invoices where seller_id = $1 and status = 'open' limit 1", [sellerId]);
    await db.query("update copy_inv set id = 900000, seller_id = $1, buyer_id = $2, invoice_number = 'O-1'", [otherSellerId, buyer.rows[0]!.id]);
    await db.query("insert into invoices overriding system value select * from copy_inv");
    const theirs = await db.query<{ id: number }>(
      `insert into invoice_reminders (invoice_id, offset_days, tone, planned_for, status)
       values (900000, 99, 'ESCALATE', '2026-12-17', 'owner_action') returning id`,
    );
    expect((await post(`/api/owner/tasks/${theirs.rows[0]!.id}/done`, { note: "not mine" })).status).toBe(404);
  });
});

describe("invoice upload", () => {
  it("imports a books export, reports bad rows, and refuses a file without the columns", async () => {
    const dirty = await post("/api/owner/invoices/import", { fileName: "dirty.csv", data: Buffer.from(invoicesToCsv(data.dirty)).toString("base64") });
    expect(dirty.status).toBe(200);
    const r = (await dirty.json()) as { rejected: unknown[]; totalRows: number };
    expect(r.totalRows).toBe(data.dirty.length);
    expect(r.rejected.length).toBeGreaterThan(0);
    const bad = await post("/api/owner/invoices/import", { fileName: "x.csv", data: Buffer.from("a,b\n1,2\n").toString("base64") });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { message: string }).message).toContain("Still needed: Bill number");
  });
});

describe("settings", () => {
  it("shows the business rules with the defaults, and saves a change that applies at once", async () => {
    const s = (await (await get("/api/owner/settings")).json()) as {
      settings: { contact: { capsPerBuyer: { perWeek: number } } };
      defaults: { contact: { capsPerBuyer: { perWeek: number } } };
    };
    expect(s.settings.contact.capsPerBuyer.perWeek).toBe(s.defaults.contact.capsPerBuyer.perWeek);

    const contact = { hours: { start: "09:00", end: "18:00" }, workingDays: [1, 2, 3, 4, 5], capsPerBuyer: { perDay: 1, perWeek: 2 } };
    const saved = await post("/api/owner/settings", { contact });
    expect(saved.status).toBe(200);
    expect(((await saved.json()) as { changed: string[] }).changed).toEqual(["contact"]);
    const now = (await (await get("/api/owner/settings")).json()) as { settings: { contact: unknown } };
    expect(now.settings.contact).toEqual(contact);
  });

  it("refuses a mistake with the reason", async () => {
    const r = await post("/api/owner/settings", {
      collections: {
        ignoredReminder: { lookbackDays: 60, responseDays: 3 },
        paymentLinkValidDays: 3,
        promise: { maxDaysAhead: 15, maxPerInvoice: 2 },
        cashWarning: { weeksAhead: 6, keepAtLeast: 0, askBalanceAfterDays: 7 },
        cashView: { expectedWithinDays: 30, dsoPeriodDays: 90, weeksAhead: 4, ageingBucketDays: [30, 15], trendMonths: 6, beforeWindowDays: 90, minComparable: 10 },
      },
    });
    expect(r.status).toBe(400);
    expect(((await r.json()) as { message: string }).message).toMatch(/bucket ends must increase/);
    expect((await app.request("/api/owner/settings")).status).toBe(401);
  });
});
