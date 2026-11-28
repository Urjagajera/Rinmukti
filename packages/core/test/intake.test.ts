import { describe, expect, it } from "vitest";
import { INTAKE_COLUMNS, normaliseAccountNumber, parseIntakeCsv } from "../src";

const base: Record<string, string> = {
  account_number: "LN00100001",
  customer_id: "CUST1",
  borrower_name: "Test Borrower",
  phone: "+910123456789",
  email: "",
  preferred_language: "gu",
  address: "1, Station Road, Anand",
  pincode: "388001",
  city: "Anand",
  state: "Gujarat",
  latitude: "22.56",
  longitude: "72.93",
  product: "TWO_WHEELER",
  branch_code: "VAD01",
  sanctioned_amount: "80000",
  emi_amount: "3000",
  tenure_months: "24",
  disbursed_on: "2025-06-01",
  outstanding_principal: "50000",
  overdue_amount: "6000",
  missed_emis: "2",
  dpd: "45",
  last_payment_date: "2026-10-10",
  last_payment_amount: "3000",
  as_of_date: "2026-11-28",
};

const quote = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const csv = (...rows: Array<Partial<Record<string, string>>>) =>
  [
    INTAKE_COLUMNS.join(","),
    ...rows.map((r) => INTAKE_COLUMNS.map((c) => quote(({ ...base, ...r } as Record<string, string>)[c] ?? "")).join(",")),
  ].join("\n");

describe("normaliseAccountNumber", () => {
  it("treats formatting variants as the same account", () => {
    expect(normaliseAccountNumber(" ln-0010 0001 ")).toBe("LN00100001");
    expect(normaliseAccountNumber("LN00100001")).toBe("LN00100001");
  });
});

describe("parseIntakeCsv", () => {
  it("accepts a valid row", () => {
    const r = parseIntakeCsv(csv({}));
    expect(r.rows).toHaveLength(1);
    expect(r.rejected).toHaveLength(0);
    expect(r.rows[0]!.dpd).toBe(45);
  });

  it("rejects a repeated account in the same file, even in a different format", () => {
    const r = parseIntakeCsv(csv({}, { account_number: "ln 0010 0001" }));
    expect(r.rows).toHaveLength(1);
    expect(r.rejected).toHaveLength(1);
    expect(r.rejected[0]!.reason).toMatch(/duplicate of row 1/);
  });

  it.each([
    ["pincode", "38800", /pincode/],
    ["dpd", "0", /dpd/],
    ["borrower_name", "", /borrower_name/],
    ["disbursed_on", "2027-13-01", /disbursed_on/],
    ["phone", "12345", /phone/],
    ["product", "CAR", /product/],
    ["overdue_amount", "0", /overdue/],
  ])("rejects bad %s", (field, value, reason) => {
    const r = parseIntakeCsv(csv({ [field]: value }));
    expect(r.rows).toHaveLength(0);
    expect(r.rejected[0]!.reason).toMatch(reason);
  });

  it("rejects a payment dated after the snapshot", () => {
    const r = parseIntakeCsv(csv({ last_payment_date: "2026-12-05" }));
    expect(r.rejected[0]!.reason).toMatch(/after the snapshot/);
  });

  it("refuses a file with missing columns", () => {
    expect(() => parseIntakeCsv("account_number,dpd\nLN1,4")).toThrow(/missing required columns/);
  });

  it("handles a UTF-8 BOM and header case", () => {
    const text = "﻿" + csv({}).replace("account_number", "Account_Number");
    expect(parseIntakeCsv(text).rows).toHaveLength(1);
  });
});
