/**
 * M54: would the late-payment score have been right?
 *
 * Every past bill is scored again as it would have been CHECK_DAYS before it was due, using only what was known
 * at the start of that day, and compared with what then happened. The same is done for a simple guess: "this
 * buyer will pay as late as last time". A score that cannot beat that guess is not worth much.
 */
import type { RiskBand } from "./common";
import { scoreLatePayment, type LatePayConfig, type PaidInvoice } from "./invoices";

/** A week before the due date: still time to act, and when the first reminder goes to a risky buyer. */
export const CHECK_DAYS = 7;

export interface PastBill {
  id: number;
  number: string;
  buyerId: number;
  buyerName: string;
  invoiceDate: string;
  dueDate: string;
  amount: number;
  status: string;
  /** Date it was settled in full, or null. */
  paidOn: string | null;
  disputedInPast: boolean;
  /** Every dated payment, part payments included. */
  payments: Array<{ on: string; amount: number }>;
}
export interface PastReminder { buyerId: number; sentOn: string; openedOn: string | null; billIds: number[] }
/** A promised date the buyer missed. It is known from the day after. */
export interface MissedPromise { buyerId: number; promisedOn: string }

export interface ReplaySettings {
  latePay: LatePayConfig;
  ignoredReminder: { lookbackDays: number; responseDays: number };
}

export interface CheckedBill {
  id: number;
  number: string;
  buyerName: string;
  dueDate: string;
  /** The day the prediction is made for. */
  checkedOn: string;
  band: RiskBand;
  score: number;
  /** Days after the due date the money was expected; null for a buyer with no paid bill yet. */
  expectedDaysLate: number | null;
  /** The simple guess for the same day; null when the buyer had no paid bill yet. */
  lastTimeDaysLate: number | null;
  late: boolean;
  /** Days after the due date it was paid (negative = early); null while still unpaid. */
  actualDaysLate: number | null;
}

const DAY = 86_400_000;
const add = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const between = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);

function perBuyer<T extends { buyerId: number }>(items: T[]): Map<number, T[]> {
  const out = new Map<number, T[]>();
  for (const i of items) out.set(i.buyerId, [...(out.get(i.buyerId) ?? []), i]);
  return out;
}

/** What the score and the simple guess would have said about one bill, from what was known before `day`. */
function predict(bill: PastBill, day: string, sameBuyer: PastBill[], reminders: PastReminder[], missed: MissedPromise[], s: ReplaySettings) {
  const settled = sameBuyer
    .filter((b) => b.id !== bill.id && b.paidOn !== null && b.paidOn < day)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id - b.id);
  const history: PaidInvoice[] = settled.map((b) => ({
    amount: b.amount, dueDate: b.dueDate, paidDate: b.paidOn!, disputed: b.disputedInPast,
    paidInParts: b.payments.filter((p) => p.on < day).length > 1,
  }));
  const { lookbackDays, responseDays } = s.ignoredReminder;
  const paymentsOf = new Map(sameBuyer.map((b) => [b.id, b.payments]));
  const ignored = reminders.filter((r) =>
    r.sentOn > add(day, -lookbackDays) && r.sentOn < add(day, -responseDays) && (r.openedOn === null || r.openedOn >= day) &&
    !r.billIds.some((id) => paymentsOf.get(id)?.some((p) => p.on <= add(r.sentOn, responseDays))));
  const result = scoreLatePayment({
    invoiceAmount: bill.amount - bill.payments.filter((p) => p.on < day).reduce((sum, p) => sum + p.amount, 0),
    dueDate: bill.dueDate,
    asOf: day,
    history,
    otherOverdueCount: sameBuyer.filter((b) =>
      b.id !== bill.id && b.status !== "written_off" && b.invoiceDate < day && b.dueDate < day && (b.paidOn === null || b.paidOn >= day)).length,
    ignoredReminders: ignored.length,
    brokenPromises: new Set(missed.filter((m) => m.promisedOn < add(day, -1) && m.promisedOn > add(day, -lookbackDays)).map((m) => m.promisedOn)).size,
  }, s.latePay);
  const last = [...settled].sort((a, b) => a.paidOn!.localeCompare(b.paidOn!) || a.id - b.id).at(-1);
  return { result, lastTimeDaysLate: last ? Math.max(0, between(last.dueDate, last.paidOn!)) : null };
}

/**
 * Only bills whose outcome is certain on `today` are checked: the due date and the grace days have passed.
 * Counting quick payers of newer bills while leaving out the ones still open would flatter the result.
 */
export function replayPredictions(bills: PastBill[], reminders: PastReminder[], missed: MissedPromise[], s: ReplaySettings, today: string) {
  const grace = s.latePay.graceDays;
  const byBuyer = perBuyer(bills);
  const remindersOf = perBuyer(reminders);
  const missedOf = perBuyer(missed);
  const checked: CheckedBill[] = [];
  const left = { paidBeforeCheck: 0, disputedOrWrittenOff: 0 };
  for (const b of bills) {
    if (add(b.dueDate, grace) >= today) continue;
    if (b.status === "written_off" || (b.status === "disputed" && !b.paidOn)) { left.disputedOrWrittenOff++; continue; }
    // A bill with short terms is checked the day after it was issued.
    const day = [add(b.dueDate, -CHECK_DAYS), add(b.invoiceDate, 1)].sort()[1]!;
    if (b.paidOn !== null && b.paidOn < day) { left.paidBeforeCheck++; continue; }
    const { result, lastTimeDaysLate } = predict(b, day, byBuyer.get(b.buyerId)!, remindersOf.get(b.buyerId) ?? [], missedOf.get(b.buyerId) ?? [], s);
    const actualDaysLate = b.paidOn === null ? null : between(b.dueDate, b.paidOn);
    checked.push({
      id: b.id, number: b.number, buyerName: b.buyerName, dueDate: b.dueDate, checkedOn: day,
      band: result.band, score: result.score, expectedDaysLate: result.expectedDaysLate, lastTimeDaysLate,
      late: actualDaysLate === null || actualDaysLate > grace, actualDaysLate,
    });
  }
  return { checked, left };
}

export interface Tally {
  /** Bills this method warned about, and how many of those were paid on time after all. */
  flagged: number;
  falseAlarms: number;
  /** Bills paid late (or still unpaid) that it warned about. */
  caught: number;
  /** Typical error in days between the expected and the actual payment; null with nothing to compare. */
  medianErrorDays: number | null;
}

/** Counts, never percentages: the reader sees how many bills stand behind each figure. */
export function summarisePredictions(checked: CheckedBill[], graceDays: number) {
  const median = (xs: number[]) => {
    if (!xs.length) return null;
    const s = [...xs].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
  };
  const tally = (flag: (b: CheckedBill) => boolean, days: (b: CheckedBill) => number | null): Tally => {
    const flagged = checked.filter(flag);
    // Both methods need a paid bill to give a date, so they are always compared on the same bills.
    const errors = checked.flatMap((b) => (days(b) === null || b.actualDaysLate === null ? [] : [Math.abs(days(b)! - b.actualDaysLate)]));
    return { flagged: flagged.length, falseAlarms: flagged.filter((b) => !b.late).length, caught: flagged.filter((b) => b.late).length, medianErrorDays: median(errors) };
  };
  const newBuyers = checked.filter((b) => b.lastTimeDaysLate === null);
  return {
    bills: checked.length,
    late: checked.filter((b) => b.late).length,
    /** Bills from buyers with nothing paid yet: neither method has anything to go on. */
    newBuyers: { bills: newBuyers.length, late: newBuyers.filter((b) => b.late).length },
    datesCompared: checked.filter((b) => b.expectedDaysLate !== null && b.actualDaysLate !== null).length,
    likelyLate: tally((b) => b.band === "HIGH", (b) => b.expectedDaysLate),
    watchOrWorse: tally((b) => b.band !== "LOW", (b) => b.expectedDaysLate),
    lastTime: tally((b) => (b.lastTimeDaysLate ?? 0) > graceDays, (b) => b.lastTimeDaysLate),
  };
}
