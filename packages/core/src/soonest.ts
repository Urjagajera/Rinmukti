import { addDays } from "./common";
import { daysBetween } from "./invoices";

/** How many bills the recovery assistant puts first. */
export const SOONEST = 7;
/** Fewer paid bills than this say too little about a buyer. */
const ENOUGH = 3;

export interface SoonCandidate {
  id: number; due: string; status: string; owed: number;
  /** An active promise for this bill. */
  promisedOn: string | null;
  /** A promise or installment on this bill was already missed. */
  missed: boolean;
  /** Days after the due date on which this buyer paid their last bills. Negative is early. */
  lates: number[];
}
export interface SoonBill { id: number; expected: string; promised: boolean; usual: number | null; onTime: number; of: number }

/**
 * The unpaid bills most likely to be paid soonest, going by what each buyer did before. For a bill that is already
 * late, only the times the buyer took at least this long count. A buyer who never took this long is left out:
 * nothing in their past says when this one will come.
 */
export function likelySoonest(bills: SoonCandidate[], today: string, graceDays: number, max = SOONEST): SoonBill[] {
  const mean = (n: number[]) => Math.round(n.reduce((a, b) => a + b, 0) / n.length);
  return bills.flatMap((b) => {
    if (b.status === "disputed" || b.missed) return [];
    const promised = b.promisedOn !== null && b.promisedOn >= today;
    const still = b.lates.filter((d) => d >= daysBetween(b.due, today));
    // Agreed installments arrive in parts, on their own dates.
    if (!promised && (b.status === "promise_to_pay" || b.lates.length < ENOUGH || !still.length)) return [];
    return [{ owed: b.owed, bill: {
      id: b.id, promised, expected: promised ? b.promisedOn! : addDays(b.due, mean(still)),
      usual: b.lates.length ? mean(b.lates) : null, onTime: b.lates.filter((d) => d <= graceDays).length, of: b.lates.length,
    } }];
  }).sort((a, b) => a.bill.expected.localeCompare(b.bill.expected) || b.bill.onTime - a.bill.onTime || b.owed - a.owed)
    .slice(0, max).map((x) => x.bill);
}
