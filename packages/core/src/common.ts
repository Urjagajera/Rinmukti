/** Small helpers shared by the invoice, reminder and payment rules. */

export type RiskBand = "LOW" | "MEDIUM" | "HIGH";

/** One explained contribution to a score: every point has a reason. */
export interface Reason {
  factor: string;
  points: number;
  text: string;
}

/** Languages reminders are written in (Gujarati, Hindi, Marathi, English). */
export const LANGUAGES = ["gu", "hi", "mr", "en"] as const;

/** A CSV row left out at intake, with the reason, kept for review. */
export interface RejectedRow {
  rowNumber: number; // 1-based data row number (header excluded)
  reason: string;
  raw: Record<string, string>;
}

/**
 * Invoice numbers arrive in different shapes from different exports ("INV/2026-27/0042",
 * "inv 2026-27 0042"). Normalising them is what makes "no duplicates" hold in practice.
 */
export function normaliseInvoiceNumber(raw: string): string {
  return raw.trim().toUpperCase().replace(/[\s\-_/.]/g, "");
}

/** Indian digit grouping: 1234567 -> 12,34,567 */
export function formatInr(n: number): string {
  return Math.round(n).toLocaleString("en-IN");
}

const IST_OFFSET_MIN = 330;

/** Calendar date in India (IST) for a moment in time. */
export const istDate = (d: Date) => new Date(d.getTime() + IST_OFFSET_MIN * 60_000).toISOString().slice(0, 10);

/** Adds n days to a YYYY-MM-DD date. */
export const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
