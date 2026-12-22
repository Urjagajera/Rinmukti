import { parseLooseDate, parseTable } from "./tableImport";

export const scanLabels = {
  invoice_number: "Bill number",
  buyer_name: "Buyer name",
  invoice_date: "Bill date",
  due_date: "Due date",
  amount: "Bill total (INR)",
  amount_pending: "Still owed (INR)",
} as const;
export type ScanFields = Record<keyof typeof scanLabels, string>;
export type ScanDraft = { fields: ScanFields; text: string; ticket: string };
export type CheckedScan = {
  number: string;
  buyer: string;
  issued: string;
  due: string;
  total: number;
  pending: number;
};

// Only suggest labelled values. Conflicting readings and unlabelled numbers need human input.
export function scanFields(text: string): ScanFields {
  const lines = text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const pick = (label: RegExp) => {
    const values = new Set(lines.map((line) => line.match(label)?.[1]?.trim()).filter(Boolean));
    return values.size === 1 ? [...values][0]! : "";
  };
  const date = (label: RegExp) => parseLooseDate(pick(label)) ?? "";
  const money = (label: RegExp) => {
    const raw = pick(label).replace(/^(?:INR|Rs\.?|₹)\s*/i, "");
    return /^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?$/.test(raw)
      ? raw.replaceAll(",", "")
      : "";
  };
  return {
    invoice_number: pick(/^(?:tax\s+)?(?:invoice|bill)\s*(?:no\.?|number|#)\s*[:#-]?\s*([a-z0-9][a-z0-9_./-]{0,39})$/i),
    buyer_name: pick(/^(?:bill(?:ed)? to|buyer(?: name)?|customer(?: name)?|party name)\s*[:\-]?\s+(.{1,200})$/i),
    invoice_date: date(/^(?:(?:invoice|bill)\s+)?date\s*:?\s*(.+)$/i),
    due_date: date(/^(?:due date|payment due(?: date)?|due on)\s*:?\s*(.+)$/i),
    amount: money(/^(?:invoice total|grand total|total amount|invoice amount|total)\s*:?\s*(.+)$/i),
    amount_pending: money(/^(?:balance due|amount due|amount pending|outstanding amount|total due)\s*:?\s*(.+)$/i),
  };
}
export function parseScan(f: ScanFields) {
  const keys = Object.keys(scanLabels) as (keyof ScanFields)[];
  return parseTable(
    [keys, keys.map((k) => f[k])],
    0,
    { invoice_number: 0, buyer_name: 1, invoice_date: 2, due_date: 3, amount: 4, amount_pending: 5 },
    {},
  );
}
