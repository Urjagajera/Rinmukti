import { describe, expect, it } from "vitest";
import { parseInvoiceCsv } from "../src";

const header =
  "invoice_number,buyer_code,buyer_name,buyer_phone,buyer_language,buyer_city,invoice_date,acceptance_date,agreed_due_date,due_date,amount,amount_paid,paid_on,disputed";
const row = (over: Record<string, string> = {}) => {
  const r = {
    invoice_number: "INV/2026-27/0001", buyer_code: "b001", buyer_name: "Demo Buyer", buyer_phone: "+91 0123456789",
    buyer_language: "", buyer_city: "Surat", invoice_date: "2026-11-01", acceptance_date: "", agreed_due_date: "2026-12-01",
    due_date: "2026-12-01", amount: "10000", amount_paid: "", paid_on: "", disputed: "", ...over,
  };
  return Object.values(r).join(",");
};

describe("parseInvoiceCsv", () => {
  it("normalises numbers and fills defaults", () => {
    const p = parseInvoiceCsv(`${header}\n${row()}\n`);
    expect(p.rejected).toEqual([]);
    expect(p.rows[0]).toMatchObject({
      invoice_number: "INV2026270001", buyer_code: "B001", buyer_phone: "+910123456789", buyer_language: "gu",
      acceptance_date: "2026-11-01", amount_paid: 0, disputed: false,
    });
  });

  it("rejects the same invoice written another way", () => {
    const p = parseInvoiceCsv(`${header}\n${row()}\n${row({ invoice_number: "inv 2026-27 0001" })}\n`);
    expect(p.rows).toHaveLength(1);
    expect(p.rejected[0]!.reason).toBe("duplicate of row 1 (invoice INV2026270001)");
  });

  it("checks payment consistency and date order", () => {
    const p = parseInvoiceCsv([
      header,
      row({ invoice_number: "A1", amount_paid: "10000" }), // fully paid without a date
      row({ invoice_number: "A2", amount_paid: "4000", paid_on: "2026-11-20" }), // date on a part payment
      row({ invoice_number: "A3", amount_paid: "12000" }), // overpaid
      row({ invoice_number: "A4", due_date: "2026-10-01" }), // due before invoice
      row({ invoice_number: "A5", amount_paid: "10000", paid_on: "2026-11-20", disputed: "yes" }), // fine
    ].join("\n"));
    expect(p.rejected.map((r) => r.reason)).toEqual([
      "paid_on: fully paid invoice needs paid_on",
      "paid_on: paid_on is only for fully paid invoices",
      "amount_paid: paid more than the invoice amount",
      "due_date: due before the invoice date",
    ]);
    expect(p.rows.map((r) => [r.invoice_number, r.disputed])).toEqual([["A5", true]]);
  });

  it("refuses a file without the required columns", () => {
    expect(() => parseInvoiceCsv("invoice_number,amount\nA1,100\n")).toThrow(/missing required columns/);
  });
});
