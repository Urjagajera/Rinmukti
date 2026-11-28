import Papa from "papaparse";
import { z } from "zod";

/**
 * Account numbers arrive in different shapes from different exports
 * ("ln-0001 23", "LN000123"). Normalising them is what makes "no duplicates" hold in practice.
 */
export function normaliseAccountNumber(raw: string): string {
  return raw.trim().toUpperCase().replace(/[\s\-_/.]/g, "");
}

export const INTAKE_COLUMNS = [
  "account_number",
  "customer_id",
  "borrower_name",
  "phone",
  "email",
  "preferred_language",
  "address",
  "pincode",
  "city",
  "state",
  "latitude",
  "longitude",
  "product",
  "branch_code",
  "sanctioned_amount",
  "emi_amount",
  "tenure_months",
  "disbursed_on",
  "outstanding_principal",
  "overdue_amount",
  "missed_emis",
  "dpd",
  "last_payment_date",
  "last_payment_amount",
  "as_of_date",
] as const;

export const PRODUCTS = ["TWO_WHEELER", "MSME"] as const;
export const LANGUAGES = ["gu", "hi", "mr", "en"] as const;

const isoDate = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD")
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)), "invalid date");
const optional = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), schema.optional());
const money = z.coerce.number().finite();
const int = z.coerce.number().int();

export const intakeRowSchema = z
  .object({
    account_number: z.string().trim().min(1, "required").transform(normaliseAccountNumber)
      .pipe(z.string().regex(/^[A-Z0-9]{4,30}$/, "invalid account number")),
    customer_id: z.string().trim().min(1, "required"),
    borrower_name: z.string().trim().min(1, "required"),
    // Format check only: +91 followed by 10 digits.
    phone: z.string().trim().transform((s) => s.replace(/[\s-]/g, ""))
      .pipe(z.string().regex(/^\+91\d{10}$/, "phone must be +91 followed by 10 digits")),
    email: optional(z.string().trim().email("invalid email")),
    preferred_language: z.string().trim().toLowerCase().pipe(z.enum(LANGUAGES)),
    address: z.string().trim().min(1, "required"),
    pincode: z.string().trim().regex(/^[1-9]\d{5}$/, "pincode must be 6 digits"),
    city: z.string().trim().min(1, "required"),
    state: z.string().trim().min(1, "required"),
    latitude: optional(z.coerce.number().min(-90).max(90)),
    longitude: optional(z.coerce.number().min(-180).max(180)),
    product: z.string().trim().toUpperCase().pipe(z.enum(PRODUCTS)),
    branch_code: z.string().trim().toUpperCase().min(1, "required"),
    sanctioned_amount: money.positive(),
    emi_amount: money.positive(),
    tenure_months: int.positive(),
    disbursed_on: isoDate,
    outstanding_principal: money.nonnegative(),
    overdue_amount: money.positive("an overdue account must have an overdue amount"),
    missed_emis: int.nonnegative(),
    dpd: int.positive("dpd must be at least 1 for an overdue account"),
    last_payment_date: optional(isoDate),
    last_payment_amount: optional(money.nonnegative()),
    as_of_date: isoDate,
  })
  .superRefine((r, ctx) => {
    if (r.disbursed_on > r.as_of_date) {
      ctx.addIssue({ code: "custom", path: ["disbursed_on"], message: "disbursed after the snapshot date" });
    }
    if (r.last_payment_date && r.last_payment_date > r.as_of_date) {
      ctx.addIssue({ code: "custom", path: ["last_payment_date"], message: "payment after the snapshot date" });
    }
  });

export type IntakeRow = z.infer<typeof intakeRowSchema>;

export interface RejectedRow {
  rowNumber: number; // 1-based data row number (header excluded)
  reason: string;
  raw: Record<string, string>;
}

export interface ParsedIntake {
  rows: Array<IntakeRow & { rowNumber: number }>;
  rejected: RejectedRow[];
  totalRows: number;
}

/**
 * Parse and validate a lender CSV export. Rows that fail validation, and any later row that
 * repeats an account number already seen in the same file, are rejected with a reason.
 */
export function parseIntakeCsv(csvText: string): ParsedIntake {
  const parsed = Papa.parse<Record<string, string>>(csvText.replace(/^﻿/, ""), {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (h) => h.trim().toLowerCase(),
  });

  const headers = parsed.meta.fields ?? [];
  const missing = INTAKE_COLUMNS.filter((c) => !headers.includes(c));
  if (missing.length) {
    throw new Error(`CSV is missing required columns: ${missing.join(", ")}`);
  }

  const rows: ParsedIntake["rows"] = [];
  const rejected: RejectedRow[] = [];
  const seen = new Map<string, number>();

  parsed.data.forEach((raw, i) => {
    const rowNumber = i + 1;
    const result = intakeRowSchema.safeParse(raw);
    if (!result.success) {
      const reason = result.error.issues
        .map((iss) => `${iss.path.join(".") || "row"}: ${iss.message}`)
        .join("; ");
      rejected.push({ rowNumber, reason, raw });
      return;
    }
    const firstRow = seen.get(result.data.account_number);
    if (firstRow !== undefined) {
      rejected.push({
        rowNumber,
        reason: `duplicate of row ${firstRow} (account ${result.data.account_number})`,
        raw,
      });
      return;
    }
    seen.set(result.data.account_number, rowNumber);
    rows.push({ ...result.data, rowNumber });
  });

  return { rows, rejected, totalRows: parsed.data.length };
}
