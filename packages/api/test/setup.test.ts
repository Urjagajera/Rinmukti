import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { creditProfile, DEFAULT_CREDIT_RULES, DEFAULT_SELLER_SETTINGS, resolveSellerSettings } from "@rinmukti/core";
import { fromPglite, memoryOutbox, migrate, mockGateway, runRemindersFor, verifyAuditLog, type Db } from "@rinmukti/db";
import { createApp } from "../src";

// M51: three new businesses set themselves up from nothing.
const NOW = new Date("2026-12-24T11:00:00+05:30");
let db: Db;
let app: ReturnType<typeof createApp>;
const tokens: Record<string, string> = {};
const call = async (who: string, path: string, body?: unknown) => {
  const r = await app.request(path, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", authorization: `Bearer ${tokens[who] ?? ""}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: (await r.json()) as any };
};
const idOf = async (code: string) => (await db.query<{ id: number }>("select id::int from sellers where code = $1", [code])).rows[0]!.id;
const run = async (code: string, at = NOW) => runRemindersFor(db, await idOf(code), at, memoryOutbox(), "http://test");
const settings = async (who: string) => (await call(who, "/api/owner/settings")).body.settings;
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const bill = (n: number, change = {}) => ({ submission: uuid(n), newBuyer: { name: "Mehta Fabrics" }, number: `B${n}`, invoiceDate: "2026-11-01", amount: "10000", ...change });

const ANSWERS = {
  WEAVE: { industry: "TEXTILES", activity: "MAKE", size: "SMALL", udyamNumber: "UDYAM-GJ-01-1234567", creditDays: 45, writtenTerms: true, typicalBill: 200_000, language: "gu", books: "TALLY" },
  PARTS: { industry: "PARTS", activity: "TRADE", size: "MICRO", udyamNumber: "UDYAM-GJ-01-7654321", creditDays: 30, writtenTerms: false, typicalBill: 25_000, workingDays: [1, 2, 3, 4, 5], hours: { start: "09:30", end: "18:00" } },
  ADVICE: { industry: "PROFESSIONAL", activity: "SERVICE", size: "MEDIUM", creditDays: 7, language: "en", books: "PAPER" },
} as const;

beforeAll(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  app = createApp({ db, authSecret: new TextEncoder().encode("x".repeat(32)), gateway: mockGateway({ publicBaseUrl: "http://test" }), now: () => NOW, registration: true });
  for (const code of [...Object.keys(ANSWERS), "SKIPS"]) {
    const r = await call("", "/api/owner/register", { code, legalName: `${code} Works`, ownerName: "Owner", city: "Surat", state: "Gujarat", enterpriseSize: "MICRO", isTrader: false, pin: "739104" });
    tokens[code] = r.body.token;
  }
});
afterAll(() => db.close());

it("adds a first buyer with the first bill, once, and never a second copy of the same firm", async () => {
  // No usual credit days yet, so the due date has to be given.
  expect((await call("WEAVE", "/api/owner/bills", bill(1))).body.message).toContain("Due date");
  const first = bill(1, { dueDate: "2026-12-20", newBuyer: { name: "Mehta Fabrics", phone: "98765 43210" } });
  const [a, b] = await Promise.all([call("WEAVE", "/api/owner/bills", first), call("WEAVE", "/api/owner/bills", first)]);
  expect([a.status, b.status]).toEqual([200, 200]);
  expect(b.body).toEqual(a.body);
  const again = await call("WEAVE", "/api/owner/bills", bill(2, { dueDate: "2026-12-20", newBuyer: { name: "M/s. MEHTA FABRICS" } }));
  expect(again.status).toBe(409);
  expect(again.body.message).toContain("You already have Mehta Fabrics");
  const { buyers } = (await call("WEAVE", "/api/owner/buyers")).body;
  expect(buyers).toMatchObject([{ name: "Mehta Fabrics", phone: "+919876543210", openInvoices: 1, newBuyer: true }]);
  expect((await call("WEAVE", "/api/owner/bills", bill(3, { dueDate: "2026-12-20", buyerCode: buyers[0].buyerCode }))).status).toBe(400); // both given
  expect((await call("WEAVE", "/api/owner/bills", bill(3, { dueDate: "2026-12-20", newBuyer: { name: "Shah Silk", phone: "12" } }))).body.message).toContain("10-digit");
});

it("sends nothing until the owner approves, even when reminders are due", async () => {
  expect((await call("WEAVE", "/api/owner/overview")).body).toMatchObject({ hasBills: true, rulesApproved: false });
  expect(await run("WEAVE")).toMatchObject({ setupNeeded: true, messagesSent: 0, ownerTasks: 0 });
  const preview = await call("WEAVE", "/api/owner/setup/preview", ANSWERS.WEAVE);
  expect(preview.status).toBe(200);
  expect((await call("WEAVE", "/api/owner/setup")).body).toMatchObject({ approved: false, answers: {} }); // looking is not approving
  expect(await settings("WEAVE")).toEqual(DEFAULT_SELLER_SETTINGS);
  expect((await db.query("select 1 from reminder_messages")).rows).toEqual([]);

  const saved = await call("WEAVE", "/api/owner/setup", ANSWERS.WEAVE);
  expect(saved.body.rules).toEqual(preview.body.rules); // what was approved is what was shown
  expect((await call("WEAVE", "/api/owner/setup")).body).toMatchObject({ approved: true, answers: ANSWERS.WEAVE, business: { udyam: true, size: "SMALL", isTrader: false } });
  expect(await run("WEAVE")).toMatchObject({ setupNeeded: false, messagesSent: 1 });
  expect((await verifyAuditLog(db)).ok).toBe(true);
});

it("gives three different businesses three sensible sets of rules", async () => {
  for (const who of ["PARTS", "ADVICE"] as const) expect((await call(who, "/api/owner/setup", ANSWERS[who])).status).toBe(200);
  const [weave, parts, advice] = [await settings("WEAVE"), await settings("PARTS"), await settings("ADVICE")];
  const first = (s: any) => s.schedule.HIGH[0].offsetDays;
  expect([first(weave), first(parts), first(advice)]).toEqual([-10, -7, -3]);
  expect([weave.billing.creditDays, parts.billing.creditDays, advice.billing.creditDays]).toEqual([45, 30, 7]);
  expect([weave.credit.newBuyerLimit, parts.credit.newBuyerLimit, advice.credit.newBuyerLimit]).toEqual([200_000, 25_000, 0]);
  expect(parts.contact).toMatchObject({ hours: { start: "09:30", end: "18:00" }, workingDays: [1, 2, 3, 4, 5] });
  expect(advice.contact).toEqual(DEFAULT_SELLER_SETTINGS.contact);
  expect(new Set([weave, parts, advice].map((s) => JSON.stringify(s))).size).toBe(3);
});

it("never offers a trader or a medium business a claim that does not apply", async () => {
  const legal = async (who: keyof typeof ANSWERS, change = {}) => {
    const { rules, legal } = (await call(who, "/api/owner/setup/preview", { ...ANSWERS[who], ...change })).body;
    return { ...legal, text: JSON.stringify(rules.find((r: any) => r.title === "Legal notices")) };
  };
  expect(await legal("WEAVE")).toMatchObject({ msmed: true, tax: true });
  expect(await legal("PARTS")).toMatchObject({ msmed: true, tax: false });
  expect((await legal("PARTS")).text).toContain("After 15 days");
  expect(await legal("ADVICE")).toMatchObject({ msmed: false, tax: false });
  expect((await legal("ADVICE")).text).toContain("Not used");

  // What the buyer really reads must match: the trader on the day after its 15-day limit, the other on a late bill.
  const body = async (who: string, n: number, dueDate: string) => {
    expect((await call(who, "/api/owner/bills", bill(n, { newBuyer: { name: "Late Buyer", phone: "9876543211" }, invoiceDate: "2026-12-08", dueDate }))).status).toBe(200);
    await run(who);
    return (await db.query<{ body: string }>("select m.body from reminder_messages m join buyers b on b.id = m.buyer_id where m.seller_id = $1 and b.name = 'Late Buyer'", [await idOf(who)])).rows[0]!.body;
  };
  const trader = await body("PARTS", 10, "2027-01-31");
  expect(trader).toContain("MSMED");
  expect(trader).not.toMatch(/43B|37\(2\)|Income-tax/);
  expect(await body("ADVICE", 11, "2026-12-20")).not.toMatch(/MSMED|43B|37\(2\)|Income-tax/);
});

it("writes to new buyers in English unless the business chose another language", async () => {
  const language = async (who: string, name: string) => (await db.query<any>("select preferred_language as l from buyers where seller_id = $1 and name = $2", [await idOf(who), name])).rows[0].l;
  expect([await language("PARTS", "Late Buyer"), await language("WEAVE", "Mehta Fabrics")]).toEqual(["en", "en"]); // the second was added before setup
  await call("WEAVE", "/api/owner/bills", bill(12, { newBuyer: { name: "After Setup" } }));
  expect(await language("WEAVE", "After Setup")).toBe("gu");
});

it("uses the credit days and written terms for new bills", async () => {
  const saved = async (who: string, n: number, name: string) => {
    const r = await call(who, "/api/owner/bills", bill(n, { newBuyer: { name }, invoiceDate: "2026-12-20" }));
    return (await db.query<any>("select due_date::text as due, agreed_due_date::text as agreed, statutory_due_date::text as legal from invoices where id = $1", [r.body.id])).rows[0];
  };
  expect(await saved("WEAVE", 20, "Terms A")).toEqual({ due: "2027-02-03", agreed: "2027-02-03", legal: "2027-02-03" });
  expect(await saved("PARTS", 21, "Terms B")).toEqual({ due: "2027-01-19", agreed: null, legal: "2027-01-04" }); // nothing in writing: 15 days
  const csv = "Bill No,Party Name,Bill Date,Amount\nX1,Upload Buyer,2026-12-20,5000\n";
  const file = { fileName: "x.csv", data: Buffer.from(csv).toString("base64") };
  expect((await call("PARTS", "/api/owner/invoices/preview", file)).body).toMatchObject({ options: { creditDays: 30 }, missing: [] });
  expect((await call("SKIPS", "/api/owner/invoices/preview", file)).body.missing.length).toBeGreaterThan(0);
});

it("changes nothing for skipped questions, and can be answered again later", async () => {
  expect((await call("SKIPS", "/api/owner/setup", {})).status).toBe(200);
  expect(await settings("SKIPS")).toEqual(DEFAULT_SELLER_SETTINGS);
  expect((await call("SKIPS", "/api/owner/overview")).body.rulesApproved).toBe(true);
  expect((await call("SKIPS", "/api/owner/setup", { typicalBill: 5000 })).status).toBe(200);
  expect((await call("SKIPS", "/api/owner/setup", { size: "MEDIUM" })).status).toBe(200);
  expect(await settings("SKIPS")).toEqual({ ...DEFAULT_SELLER_SETTINGS, credit: { ...DEFAULT_CREDIT_RULES, newBuyerLimit: 5000 } });
  expect((await call("SKIPS", "/api/owner/setup")).body.answers).toEqual({ typicalBill: 5000, size: "MEDIUM" });

  const taken = await call("SKIPS", "/api/owner/setup", { udyamNumber: ANSWERS.WEAVE.udyamNumber, creditDays: 10 });
  expect(taken.status).toBe(409);
  expect((await settings("SKIPS")).billing.creditDays).toBeNull(); // nothing half saved
  for (const bad of [{ creditDays: 500 }, { industry: "SPACE" }, { hours: { start: "18:00", end: "09:00" } }, { surprise: 1 }])
    expect((await call("SKIPS", "/api/owner/setup", bad)).status).toBe(400);
  expect((await call("", "/api/owner/setup")).status).toBe(401);
});

it("keeps credit results the same with the default cut-offs, and follows changed ones", async () => {
  const facts = { outstanding: 0, overdue: 0, disputed: 0, oldestDays: 0, brokenDates: 1, ownerLimit: null, history: [0, 5, 0, 5].map((lateness, i) => ({ bill: `${i}`, amount: 100_000, lateness, paid: "2026-12-01" })) };
  expect(creditProfile(facts)).toEqual(creditProfile(facts, DEFAULT_CREDIT_RULES));
  expect(creditProfile(facts)).toMatchObject({ score: 65, suggested: 50_000 });
  expect(creditProfile(facts, { ...DEFAULT_CREDIT_RULES, goodScore: 65, fairScore: 40 }).suggested).toBe(100_000);
  expect(creditProfile(facts, { ...DEFAULT_CREDIT_RULES, missedDates: 1 }).suggested).toBe(0);
  const fresh = { ...facts, brokenDates: 0, history: [] };
  expect(creditProfile(fresh).suggested).toBeNull();
  expect(creditProfile(fresh, { ...DEFAULT_CREDIT_RULES, newBuyerLimit: 2_000 })).toMatchObject({ score: null, suggested: 200_000 });
  expect(creditProfile({ ...fresh, oldestDays: 40 }, { ...DEFAULT_CREDIT_RULES, newBuyerLimit: 2_000 }).suggested).toBe(0);
  // A bad stored value falls back instead of stopping reminders.
  expect(resolveSellerSettings({ credit: [{ goodScore: "x" }], billing: [{ creditDays: -4, language: "gu" }] })).toMatchObject({ credit: DEFAULT_CREDIT_RULES, billing: { creditDays: null, language: "gu" } });
});
