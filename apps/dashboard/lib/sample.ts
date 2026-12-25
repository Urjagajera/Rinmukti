/**
 * M65: the made-up business on the public pages. It lives only in the visitor's browser: no account, no request, no
 * database. The estimate and the message come from the same code as a real business.
 */
import { scoreLatePayment } from "../../../packages/core/src/invoices";
import type { RiskBand } from "../../../packages/core/src/common";
import type { PublicKey } from "./i18nPublic";

export const SAMPLE_SELLER = "Sample Fabrics, Surat";
export interface SampleReason { key: PublicKey; vars: Record<string, number> }
export interface SampleBill { number: string; buyer: string; amount: number; dueOn: string; daysToDue: number; band: RiskBand; reasons: SampleReason[] }

const plusDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** `late` is how many days late the buyer paid each earlier bill, oldest first. */
const BOOKS = [
  { number: "SF-118", buyer: "Mehta Garments", amount: 200_000, daysToDue: -4, usual: 120_000, late: [14, 20, 30, 34, 38] },
  { number: "SF-121", buyer: "Shah Boutique", amount: 85_000, daysToDue: 6, usual: 80_000, late: [5, 7, 6, 8] },
  { number: "SF-124", buyer: "Patel Stores", amount: 60_000, daysToDue: 12, usual: 65_000, late: [0, -1, 1, 0] },
];

const REASON: Record<string, PublicKey> = {
  avg_days_late: "Paid {n} days late on average", late_share: "{n} of the last {m} bills were late", worsening_trend: "{n} days slower on the last {m} bills",
  unusual_size: "Larger than this buyer’s usual bill", already_overdue: "Already {n} days past the due date", expected_late: "Expected about {n} days after the due date",
};

/** The three bills, worst first, dated around today so that they never look old. */
export function sampleBills(today: string): SampleBill[] {
  return BOOKS.map(({ usual, late, daysToDue, ...bill }) => {
    const dueOn = plusDays(today, daysToDue);
    const r = scoreLatePayment({
      invoiceAmount: bill.amount, dueDate: dueOn, asOf: today, otherOverdueCount: 0, ignoredReminders: 0, brokenPromises: 0,
      history: late.map((days, i) => {
        const due = plusDays(today, -30 * (late.length - i) - 45);
        return { amount: usual, dueDate: due, paidDate: plusDays(due, days), disputed: false, paidInParts: false };
      }),
    });
    const reasons = r.reasons.flatMap((x): SampleReason[] => {
      const [n, m] = (x.text.match(/\d+/g) ?? []).map(Number);
      const key = REASON[x.factor];
      return key ? [{ key, vars: { n: n ?? 0, m: m ?? 0 } }] : [];
    });
    return { ...bill, daysToDue, dueOn, band: r.band, reasons: r.band === "LOW" ? [{ key: "Paid earlier bills on time", vars: {} }] : reasons };
  });
}

/** What the visitor has done so far. Only the first bill, the overdue one, can be followed up. */
export interface SampleState { step: 1 | 2 | 3 | 4; sent: boolean; paying: number | null; receipts: Array<{ no: string; amount: number }> }
export type SampleAction = { do: "go"; step: SampleState["step"] } | { do: "send" } | { do: "pay"; amount: number } | { do: "confirm" } | { do: "reset" };
export const SAMPLE_START: SampleState = { step: 1, sent: false, paying: null, receipts: [] };

export const samplePaid = (s: SampleState) => s.receipts.reduce((sum, r) => sum + r.amount, 0);

/** Like the real product: a payment counts only once confirmed, and never for more than is owed. */
export function sampleStep(total: number) {
  return (s: SampleState, a: SampleAction): SampleState => {
    if (a.do === "reset") return SAMPLE_START;
    if (a.do === "go") return { ...s, step: a.step };
    if (a.do === "send") return { ...s, sent: true };
    if (a.do === "pay") return a.amount > 0 && a.amount <= total - samplePaid(s) ? { ...s, paying: a.amount } : s;
    return s.paying === null ? s : { ...s, paying: null, receipts: [...s.receipts, { no: `SAMPLE-${s.receipts.length + 1}`, amount: s.paying }] };
  };
}
