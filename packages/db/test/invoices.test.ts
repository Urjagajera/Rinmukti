import { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { DEMO_SELLER, generateInvoices, invoicesToCsv } from "@rinmukti/seed";
import { fromPglite, getReceivables, ingestInvoiceCsv, migrate, upsertSeller, type Db } from "../src";

const ASOF = "2026-12-17";
const data = generateInvoices(40, 42, ASOF);
const csv = invoicesToCsv(data.rows);
const openCount = data.rows.filter((r) => !r.paid_on).length;

let db: Db;
let sellerId: number;
beforeEach(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  sellerId = await upsertSeller(db, DEMO_SELLER);
});

const count = async (sql: string) => (await db.query<{ n: number }>(`select count(*)::int as n from ${sql}`)).rows[0]!.n;

describe("invoice intake", () => {
  it("creates one invoice per row, records settled history once, and scores every open invoice", async () => {
    const r = await ingestInvoiceCsv(db, sellerId, "a.csv", csv, ASOF);
    expect(r.invoicesCreated).toBe(data.rows.length);
    expect(r.rejected).toHaveLength(0);
    expect(r.scored).toBe(openCount);
    expect(await count("invoices")).toBe(data.rows.length);
    expect(await count("buyers")).toBe(40);
    expect(await count("invoice_payments")).toBe(data.rows.length - openCount);
    expect(await count("invoices where status not in ('paid') and late_band is null")).toBe(0);
  });

  it("re-uploading creates nothing, leaves paid invoices alone and is flagged", async () => {
    const first = await ingestInvoiceCsv(db, sellerId, "a.csv", csv, ASOF);
    const again = await ingestInvoiceCsv(db, sellerId, "a-again.csv", csv, ASOF);
    expect(again.invoicesCreated).toBe(0);
    expect(again.duplicateOfBatchId).toBe(first.batchId);
    expect(again.skipped).toHaveLength(data.rows.length - openCount);
    expect(again.skipped.every((s) => /already paid/.test(s.reason))).toBe(true);
    expect(await count("invoices")).toBe(data.rows.length);
    expect(await count("invoice_payments")).toBe(data.rows.length - openCount);
  });

  it("rejects repeats in another number format and invalid rows, and stores them", async () => {
    const r = await ingestInvoiceCsv(db, sellerId, "dirty.csv", invoicesToCsv(data.dirty), ASOF);
    expect(r.rejected).toHaveLength(3);
    expect(r.rejected[0]!.reason).toMatch(/duplicate of row 1/);
    expect(await count("invoice_intake_rejections")).toBe(3);
    expect(await count("invoices")).toBe(data.rows.length);
  });

  it("never lowers the amount paid from an older export", async () => {
    const open = data.rows.find((x) => !x.paid_on)!;
    const paidPart = { ...open, amount_paid: (Number(open.amount) / 2).toFixed(2) };
    await ingestInvoiceCsv(db, sellerId, "b.csv", invoicesToCsv([paidPart]), ASOF);
    await ingestInvoiceCsv(db, sellerId, "older.csv", invoicesToCsv([open]), ASOF);
    const row = (await db.query<{ amount_paid: string; status: string }>(
      "select amount_paid::text, status::text from invoices",
    )).rows[0]!;
    expect(Number(row.amount_paid)).toBe(Number(open.amount) / 2);
    expect(row.status).toBe("part_paid");
  });
});

describe("receivables queue", () => {
  it("ranks chronic late payers above punctual buyers and explains each score", async () => {
    await ingestInvoiceCsv(db, sellerId, "a.csv", csv, ASOF);
    const { items, summary } = await getReceivables(db, sellerId, ASOF);
    expect(items).toHaveLength(openCount);
    expect(summary.openInvoices).toBe(openCount);

    const persona = new Map(data.buyers.map((b) => [b.code, b.persona]));
    const top = items.slice(0, 5).map((i) => persona.get(i.buyerCode));
    expect(top.every((p) => p === "CHRONIC" || p === "WORSENING")).toBe(true);
    const punctual = items.filter((i) => persona.get(i.buyerCode) === "PUNCTUAL");
    expect(punctual.length).toBeGreaterThan(0);
    expect(punctual.every((i) => i.band !== "HIGH")).toBe(true);
    expect(items.filter((i) => i.score > 0).every((i) => i.reasons.length > 0)).toBe(true);
    // Statutory terms: the demo seller is a small, Udyam-registered manufacturer.
    expect(items.every((i) => i.statutoryDueDate !== null && i.s43bhApplies)).toBe(true);
  });

  it("summarises outstanding, overdue, at-risk and DSO consistently", async () => {
    await ingestInvoiceCsv(db, sellerId, "a.csv", csv, ASOF);
    const { items, summary } = await getReceivables(db, sellerId, ASOF);
    const sum = (xs: typeof items) => Math.round(xs.reduce((s, i) => s + i.outstanding, 0) * 100) / 100;
    expect(summary.outstanding).toBeCloseTo(sum(items), 2);
    expect(summary.overdue).toBeCloseTo(sum(items.filter((i) => i.daysToDue < 0)), 2);
    expect(summary.atRisk).toBeCloseTo(sum(items.filter((i) => i.band === "HIGH")), 2);
    expect(summary.dso90).toBeGreaterThan(0);
  });
});
