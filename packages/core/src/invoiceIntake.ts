/**
 * Invoice CSV intake for the MSME framing: the seller's sales register (Tally / Excel export).
 * Same guarantees as the lender intake: every row validated, in-file repeats rejected with a reason.
 * Settled history rows (paid_on set) are what the late-payment score learns each buyer's habits from.
 */
import Papa from "papaparse";
import { z } from "zod";
import { LANGUAGES, normaliseAccountNumber, type RejectedRow } from "./intake";

export const INVOICE_COLUMNS = [
  "invoice_number",
  "buyer_code",
  "buyer_name",
  "buyer_gstin",
  "buyer_contact",
  "buyer_phone",
  "buyer_email",
  "buyer_language",
  "buyer_city",
  "invoice_date",
  "acceptance_date",
  "agreed_due_date",
  "due_date",
  "amount",
  "amount_paid",
  "paid_on",
  "disputed",
] as const;

/** Columns that may be left out of the file entirely. */
const OPTIONAL_COLUMNS = new Set(["buyer_gstin", "buyer_contact", "buyer_email", "acceptance_date", "agreed_due_date", "amount_paid", "paid_on", "disputed"]);

/** Invoice numbers like "INV/2026-27/0042" and "inv 2026-27 0042" are the same invoice. */
export const normaliseInvoiceNumber = normaliseAccountNumber;

const isoDate = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD")
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)), "invalid date");
const blankToUndef = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const optional = <T extends z.ZodTypeAny>(schema: T) => z.preprocess(blankToUndef, schema.optional());
const money = z.coerce.number().finite();
// GSTIN: 2-digit state code, 10-char PAN, entity digit, 'Z', check character. Format check only.
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export const invoiceRowSchema = z
  .object({
    invoice_number: z.string().trim().min(1, "required").transform(normaliseInvoiceNumber)
      .pipe(z.string().regex(/^[A-Z0-9]{2,40}$/, "invalid invoice number")),
    buyer_code: z.string().trim().toUpperCase().min(1, "required"),
    buyer_name: z.string().trim().min(1, "required"),
    buyer_gstin: optional(z.string().trim().toUpperCase().regex(GSTIN, "invalid GSTIN")),
    buyer_contact: optional(z.string().trim()),
    buyer_phone: z.string().trim().transform((s) => s.replace(/[\s-]/g, ""))
      .pipe(z.string().regex(/^\+91\d{10}$/, "phone must be +91 followed by 10 digits")),
    buyer_email: optional(z.string().trim().email("invalid email")),
    buyer_language: z.preprocess((v) => blankToUndef(v) ?? "gu", z.string().trim().toLowerCase().pipe(z.enum(LANGUAGES))),
    buyer_city: z.string().trim().min(1, "required"),
    invoice_date: isoDate,
    acceptance_date: optional(isoDate),
    agreed_due_date: optional(isoDate),
    due_date: isoDate,
    amount: money.positive(),
    amount_paid: z.preprocess((v) => blankToUndef(v) ?? "0", money.nonnegative()),
    paid_on: optional(isoDate),
    disputed: z.preprocess(
      (v) => (typeof v === "string" ? v.trim().toLowerCase() : v),
      z.enum(["", "y", "yes", "true", "1", "n", "no", "false", "0"]).optional(),
    ).transform((v) => v === "y" || v === "yes" || v === "true" || v === "1"),
  })
  .transform((r) => ({ ...r, acceptance_date: r.acceptance_date ?? r.invoice_date }))
  .superRefine((r, ctx) => {
    if (r.acceptance_date < r.invoice_date) {
      ctx.addIssue({ code: "custom", path: ["acceptance_date"], message: "accepted before the invoice date" });
    }
    if (r.due_date < r.invoice_date) {
      ctx.addIssue({ code: "custom", path: ["due_date"], message: "due before the invoice date" });
    }
    if (r.amount_paid > r.amount) {
      ctx.addIssue({ code: "custom", path: ["amount_paid"], message: "paid more than the invoice amount" });
    }
    if (r.paid_on) {
      if (r.amount_paid !== r.amount) {
        ctx.addIssue({ code: "custom", path: ["paid_on"], message: "paid_on is only for fully paid invoices" });
      }
      if (r.paid_on < r.invoice_date) {
        ctx.addIssue({ code: "custom", path: ["paid_on"], message: "paid before the invoice date" });
      }
    } else if (r.amount_paid === r.amount) {
      ctx.addIssue({ code: "custom", path: ["paid_on"], message: "fully paid invoice needs paid_on" });
    }
  });

export type InvoiceRow = z.infer<typeof invoiceRowSchema>;

export interface ParsedInvoices {
  rows: Array<InvoiceRow & { rowNumber: number }>;
  rejected: RejectedRow[];
  totalRows: number;
}

export function parseInvoiceCsv(csvText: string): ParsedInvoices {
  const parsed = Papa.parse<Record<string, string>>(csvText.replace(/^﻿/, ""), {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (h) => h.trim().toLowerCase(),
  });
  const headers = parsed.meta.fields ?? [];
  const missing = INVOICE_COLUMNS.filter((c) => !OPTIONAL_COLUMNS.has(c) && !headers.includes(c));
  if (missing.length) throw new Error(`CSV is missing required columns: ${missing.join(", ")}`);

  const rows: ParsedInvoices["rows"] = [];
  const rejected: RejectedRow[] = [];
  const seen = new Map<string, number>();
  parsed.data.forEach((raw, i) => {
    const rowNumber = i + 1;
    const result = invoiceRowSchema.safeParse(raw);
    if (!result.success) {
      const reason = result.error.issues.map((iss) => `${iss.path.join(".") || "row"}: ${iss.message}`).join("; ");
      rejected.push({ rowNumber, reason, raw });
      return;
    }
    const first = seen.get(result.data.invoice_number);
    if (first !== undefined) {
      rejected.push({ rowNumber, reason: `duplicate of row ${first} (invoice ${result.data.invoice_number})`, raw });
      return;
    }
    seen.set(result.data.invoice_number, rowNumber);
    rows.push({ ...result.data, rowNumber });
  });
  return { rows, rejected, totalRows: parsed.data.length };
}
