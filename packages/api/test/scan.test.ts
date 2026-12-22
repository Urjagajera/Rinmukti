import { PGlite } from "@electric-sql/pglite";
import { it, expect } from "vitest";
import { SignJWT } from "jose";
import { scanFields } from "@rinmukti/core";
import { migrate, fromPglite, upsertSeller } from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { recognizeInvoice, reviewScan } from "../src/scan";

const values = scanFields(`Invoice No: AB-12
Bill To: Demo Mills
Invoice Date: 1-Dec-26
Due Date: 2026-12-31
Grand Total: INR 1,20,000.50
Balance Due: 90,000.25`);
it("suggests labelled values and leaves conflicting or negative amounts blank", () => {
  expect(values).toEqual({
    invoice_number: "AB-12",
    buyer_name: "Demo Mills",
    invoice_date: "2026-12-01",
    due_date: "2026-12-31",
    amount: "120000.50",
    amount_pending: "90000.25",
  });
  expect(scanFields("Total: 500\nGrand Total: 400\nBalance Due -300")).toMatchObject({
    amount: "",
    amount_pending: "",
  });
});
it("rejects unrelated files before invoking OCR", async () => {
  await expect(recognizeInvoice(Buffer.from("fake scan"))).rejects.toThrow(/PDF/);
});
it("requires a seller-specific review, binds corrections to approval, and refuses repeat files and numbers", async () => {
  const db = fromPglite(new PGlite());
  try {
    await migrate(db);
    const seller = await upsertSeller(db, DEMO_SELLER);
    const secret = new TextEncoder().encode("demo-secret-only".repeat(3));
    const issue = (digest: string) =>
      new SignJWT({ digest })
        .setProtectedHeader({ alg: "HS256" })
        .setAudience("invoice-scan")
        .setSubject(String(seller))
        .setExpirationTime("10m")
        .sign(secret);
    const ticket = await issue("a".repeat(64));
    const review = (body: unknown, owner = seller) => reviewScan(db, owner, secret, body, "2026-12-22", "demo");
    const base = { values, ticket, confirm: false };
    await expect(review(base, seller + 1)).rejects.toThrow(/unavailable/);
    await expect(review({ ...base, confirm: true })).rejects.toThrow(/unavailable/);
    await expect(review({ ...base, values: { ...values, amount_pending: "130000" } })).rejects.toThrow(/more than/);
    const checked = await review(base);
    expect(checked.check).toMatchObject({ number: "AB12", pending: 90000.25 });
    const save = { ...base, ticket: checked.approval, confirm: true };
    await expect(review({ ...save, values: { ...values, buyer_name: "Changed" } })).rejects.toThrow(/changed/);
    expect((await db.query("select id from invoices")).rows).toHaveLength(0);
    expect((await review(save)).saved?.total).toBe(120000.5);
    await expect(review({ ...base, values: { ...values, invoice_number: "X99" } })).rejects.toThrow(
      /already been imported/,
    );
    await expect(review({ ...base, ticket: await issue("b".repeat(64)) })).rejects.toThrow(/already exists/);
    expect((await db.query("select invoice_number,amount_paid::text from invoices")).rows).toEqual([
      { invoice_number: "AB12", amount_paid: "30000.25" },
    ]);
  } finally {
    await db.close();
  }
});
