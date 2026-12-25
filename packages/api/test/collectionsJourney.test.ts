import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, it, expect } from "vitest";
import {
  fromPglite,
  migrate,
  upsertSeller,
  setOwnerPin,
  mockGateway,
  verifyAuditLog,
  runScheduledBriefings,
  type Db,
  type BriefingDesk,
  type CashView,
  type OwnerOverview,
  type ReceivableItem,
  type RecoveryFile,
} from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src";

const clock = (day: number) => new Date(`2026-12-${day}T11:00:00+05:30`);
let now: Date, db: Db, app: ReturnType<typeof createApp>, auth: string;
const request = (path: string, body?: object) =>
  app.request("/api/owner/" + path, {
    method: body ? "POST" : "GET",
    headers: { authorization: auth, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
async function owner<T = unknown>(path: string, body?: object) {
  const res = await request(path, body);
  const json = await res.json();
  expect(res.status, `${path} ${res.ok ? "" : JSON.stringify(json)}`).toBe(200);
  return json as T;
}
const overview = () => owner<OwnerOverview>("overview");
const cash = () => owner<CashView>("cash");
const briefing = () => owner<BriefingDesk>("briefing");
const credit = async () =>
  (await owner<{ buyers: { score: number; brokenDates: number; outstanding: number }[] }>("credit")).buyers[0]!;
const form = (body: Record<string, string>) => ({ method: "POST", body: new URLSearchParams(body) });
const header =
  "Invoice Number,Customer Name,Customer Code,Customer Phone,Invoice Date,Due Date,Total,Balance,Invoice Status,Paid On";
const current = "RM-30,Lotus Mills,L30,9876543210,2026-12-01,2026-12-14,200000";
const upload = (rows: string[]) => ({
  fileName: "books.csv",
  data: Buffer.from([header, ...rows].join("\n")).toString("base64"),
});
beforeEach(async () => {
  now = clock(14);
  db = fromPglite(new PGlite());
  await migrate(db);
  const seller = await upsertSeller(db, DEMO_SELLER);
  await setOwnerPin(db, seller, "2468");
  app = createApp({
    db,
    authSecret: new TextEncoder().encode("a".repeat(32)),
    gateway: mockGateway({ publicBaseUrl: "http://test" }),
    publicBaseUrl: "http://test",
    now: () => now,
  });
  auth = "";
  auth = "Bearer " + (await owner<{ token: string }>("login", { code: DEMO_SELLER.code, pin: "2468" })).token;
});
afterEach(() => db.close());

// Use the real reminder URL and checkout redirects. No invoice state or buyer tokens are seeded.
async function firstPayment() {
  const file = upload(
    [7, 8, 9]
      .map((m) => `H${m},Lotus Mills,L30,9876543210,2026-0${m}-01,2026-0${m}-15,50000,0,Paid,2026-0${m}-14`)
      .concat(current + ",200000,Sent,"),
  );
  expect(await owner("invoices/preview", file)).toMatchObject({
    preview: { ready: 4, pendingTotal: 200000, rejected: [] },
  });
  expect((await overview()).summary.openInvoices).toBe(0);
  expect(await owner("invoices/import", file)).toMatchObject({ invoicesCreated: 4 });
  const { items } = await owner<{ items: ReceivableItem[] }>("receivables");
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({
    invoiceNumber: "RM30",
    outstanding: 200000,
    band: expect.stringMatching(/^(LOW|MEDIUM|HIGH)$/),
  });
  const invoice = String(items[0]!.invoiceId);
  await owner("cash/balance", { balance: "10000" });
  expect(await owner("reminders/run", {})).toMatchObject({ messagesSent: 1 });
  expect(await owner("reminders/run", {})).toMatchObject({ messagesSent: 0 });
  const { items: messages } = await owner<{ items: { body: string }[] }>("deliveries");
  expect(messages).toHaveLength(1);
  const buyer = messages[0]!.body.match(/\/b\/[A-Za-z0-9_-]+/)![0];
  expect(await (await app.request(buyer)).text()).toContain("RM30");
  expect(
    (
      await app.request(
        buyer + "/installments",
        form({ invoice, date1: "2026-12-15", date2: "2026-12-16", date3: "2026-12-22", date4: "2026-12-29" }),
      )
    ).status,
  ).toBe(303);
  const [plan] = await owner<{ id: number }[]>("installments");
  await owner("installments/" + plan!.id, { approve: true, note: "Agreed" });
  expect((await cash()).comparison?.receipts.map((r) => r.amount)).toEqual([50000, 50000, 50000, 50000]);
  now = clock(15);
  const payment = await app.request(
    buyer + "/pay",
    form({ invoice, plan: String(plan!.id), step: "0", remaining: "5000000" }),
  );
  expect(payment.status).toBe(303);
  const checkout = new URL(payment.headers.get("location")!).pathname;
  expect((await overview()).received.last30Days).toBe(0);
  expect((await app.request(checkout + "/pay", { method: "POST" })).status).toBe(303);
  for (const mode of ["same", "new-event-id"])
    expect((await app.request(checkout + "/replay?mode=" + mode, { method: "POST" })).status).toBe(200);
  expect((await overview()).received.last30Days).toBe(50000);
  expect((await cash()).comparison).toMatchObject({
    startBalance: 60000,
    receipts: [{ date: "2026-12-16" }, { date: "2026-12-22" }, { date: "2026-12-29" }],
  });
  return invoice;
}

it("carries one missed installment through credit, recovery, owner decisions, and final settlement from books", async () => {
  const invoice = await firstPayment();
  now = clock(16);
  expect(await owner("reminders/run", {})).toMatchObject({ messagesSent: 0 });
  const before = await credit();
  expect(before.score).toBeGreaterThan(0);
  now = clock(17);
  expect(await owner("reminders/run", {})).toMatchObject({ ownerTasks: 1 });
  expect(await owner("reminders/run", {})).toMatchObject({ ownerTasks: 0 });
  expect(await owner("installments")).toMatchObject([{ status: "missed", missed: "2026-12-16" }]);
  const after = await credit();
  expect(after.score).toBeLessThan(before.score);
  expect(after).toMatchObject({ outstanding: 15000000, brokenDates: 1 });
  expect((await cash()).comparison?.receipts.some((r) => r.source === "Installment")).toBe(false);
  expect(await owner("tasks")).toMatchObject({ tasks: [{ invoiceNumber: "RM30", missedPromise: "2026-12-16" }] });
  expect(await owner("ask", { question: "Who should I call?" })).toMatchObject({ records: [{ label: "Lotus Mills" }] });
  const { file } = await owner<{ file: RecoveryFile }>("recovery?invoice=" + invoice);
  expect(file.invoice.balance).toBe("150000.00");
  expect(file.events.map((e) => e.kind)).toEqual(
    expect.arrayContaining(["Reminder", "Payment", "Missed installment", "Promise update"]),
  );
  expect(file.events.find((e) => e.kind === "Promise update")?.at).toBe("2026-12-17 11:00");
  const pdf = await request("recovery/" + invoice + "/pdf");
  expect(Buffer.from(await pdf.arrayBuffer()).toString("ascii", 0, 5)).toBe("%PDF-");
  expect(await owner("briefing/generate", {})).toEqual({ result: "created" });
  expect((await briefing()).history[0]?.summary).toMatchObject({
    received30: 50000,
    overdue: 150000,
    openTasks: 1,
    promises: { broken30Days: 1, amount: 0 },
  });
  now = clock(18);
  const paid = upload([current + ",0,Paid,2026-12-18"]);
  for (let i = 0; i < 2; i++) await owner("invoices/import", paid);
  expect((await overview()).summary.outstanding).toBe(0);
  expect((await overview()).received.last30Days).toBe(200000);
  expect((await cash()).comparison).toMatchObject({ received30: 200000, startBalance: 210000, receipts: [] });
  expect(await owner("ask", { question: "How much did I receive in the last 30 days?" })).toMatchObject({
    amount: 200000,
  });
  expect((await briefing()).preview).toMatchObject({
    receivedToday: 150000,
    received30: 200000,
    openTasks: 0,
    overdue: 0,
  });
  expect((await briefing()).history[0]?.summary.overdue).toBe(150000);
  expect((await request("recovery/" + invoice + "/pdf")).status).toBe(404);
  expect((await verifyAuditLog(db)).ok).toBe(true);
});

it("records the missed milestone even if the briefing runs before the reminder worker", async () => {
  await firstPayment();
  await owner("briefing/schedule", { enabled: true, time: "08:00" });
  now = clock(17);
  expect(await runScheduledBriefings(db, now)).toEqual({ created: 1, failed: 0 });
  expect((await briefing()).history[0]?.summary).toMatchObject({
    openTasks: 1,
    promises: { broken30Days: 1, amount: 0 },
  });
  expect(await owner("deliveries")).toMatchObject({ items: [{ buyerName: "Lotus Mills" }] });
  expect(await owner("reminders/run", {})).toMatchObject({ ownerTasks: 0 });
  expect((await overview()).openTasks).toBe(1);
  expect((await briefing()).history).toHaveLength(1);
});
