/**
 * M54: would the late-payment score have been right?
 *
 * Every past bill is scored again as it would have been CHECK_DAYS before it was due, using only what was known
 * at the start of that day, and compared with what then happened. The same is done for a simple guess: "this
 * buyer will pay as late as last time". A score that cannot beat that guess is not worth much.
 */
import type { RiskBand } from "./common";
import { scoreLatePayment, type LatePayConfig, type LatePayInput, type PaidInvoice } from "./invoices";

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
  for (const i of items) {
    const list = out.get(i.buyerId);
    if (list) list.push(i);
    else out.set(i.buyerId, [i]);
  }
  return out;
}

/** How many of these sorted dates are before `day`. */
function countBefore(sorted: string[], day: string) {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! < day) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * M68: one buyer's records, sorted once. What was known on a certain day is then looked up, not worked out again from
 * every bill, which gets slow for a buyer with many bills.
 */
function buyerRecord(bills: PastBill[], reminders: PastReminder[], missed: MissedPromise[], s: ReplaySettings) {
  const { lookbackDays, responseDays } = s.ignoredReminder;
  const later = (a: string, b: string) => (a > b ? a : b);
  const settled = bills.filter((b) => b.paidOn !== null);
  const byDue = [...settled].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id - b.id);
  const byPaid = settled.sort((a, b) => a.paidOn!.localeCompare(b.paidOn!) || a.id - b.id);
  const paidDates = byPaid.map((b) => b.paidOn!);
  // For the first n bills paid: where the last of them stands in due date order, so a search never starts among later bills.
  const place = new Map(byDue.map((b, i) => [b.id, i]));
  let furthest = -1;
  const lastPlace = byPaid.map((b) => (furthest = Math.max(furthest, place.get(b.id)!)));
  // A bill is overdue from the day after its due date until the day it is paid.
  const overdueFrom = (b: PastBill) => later(b.invoiceDate, b.dueDate);
  const owed = bills.filter((b) => b.status !== "written_off");
  const started = owed.map(overdueFrom).sort();
  const ended = owed.filter((b) => b.paidOn !== null).map((b) => later(overdueFrom(b), b.paidOn!)).sort();
  // Nothing was paid on the bills of a reminder in the days it had to work.
  const payments = new Map(bills.map((b) => [b.id, b.payments]));
  const unanswered = reminders.filter((r) => {
    const until = add(r.sentOn, responseDays);
    return !r.billIds.some((id) => payments.get(id)?.some((p) => p.on <= until));
  });

  /** What was known about one unpaid bill before `day`: the facts for the score, and the simple guess. */
  return (bill: PastBill, day: string): { input: LatePayInput; lastTimeDaysLate: number | null } => {
    const paid = countBefore(paidDates, day);
    // The score looks at the most recent bills only (historyWindow), in order of their due date.
    const history: PaidInvoice[] = [];
    for (let i = paid ? lastPlace[paid - 1]! : -1; i >= 0 && history.length < s.latePay.historyWindow; i--) {
      const b = byDue[i]!;
      if (b.paidOn! >= day) continue;
      history.push({
        amount: b.amount, dueDate: b.dueDate, paidDate: b.paidOn!, disputed: b.disputedInPast,
        paidInParts: b.payments.filter((p) => p.on < day).length > 1,
      });
    }
    const since = add(day, -lookbackDays);
    const answerable = add(day, -responseDays);
    const yesterday = add(day, -1);
    const last = byPaid[paid - 1];
    return {
      input: {
        invoiceAmount: bill.amount - bill.payments.filter((p) => p.on < day).reduce((sum, p) => sum + p.amount, 0),
        dueDate: bill.dueDate,
        asOf: day,
        history: history.reverse(),
        otherOverdueCount: countBefore(started, day) - countBefore(ended, day) - (overdueFrom(bill) < day ? 1 : 0),
        ignoredReminders: unanswered.filter((r) => r.sentOn > since && r.sentOn < answerable && (r.openedOn === null || r.openedOn >= day)).length,
        brokenPromises: new Set(missed.filter((m) => m.promisedOn < yesterday && m.promisedOn > since).map((m) => m.promisedOn)).size,
      },
      lastTimeDaysLate: last ? Math.max(0, between(last.dueDate, last.paidOn!)) : null,
    };
  };
}

/** One bill as it stood on the day of the check, with what happened later. */
export interface BillFacts { bill: PastBill; day: string; input: LatePayInput; lastTimeDaysLate: number | null; late: boolean; actualDaysLate: number | null }

/**
 * Only bills whose outcome is certain on `today` are checked: the due date and the grace days have passed.
 * Counting quick payers of newer bills while leaving out the ones still open would flatter the result.
 */
export function replayFacts(bills: PastBill[], reminders: PastReminder[], missed: MissedPromise[], s: ReplaySettings, today: string) {
  const grace = s.latePay.graceDays;
  const remindersOf = perBuyer(reminders);
  const missedOf = perBuyer(missed);
  const recordOf = new Map([...perBuyer(bills)].map(([buyer, own]) =>
    [buyer, buyerRecord(own, remindersOf.get(buyer) ?? [], missedOf.get(buyer) ?? [], s)]));
  const facts: BillFacts[] = [];
  const left = { paidBeforeCheck: 0, disputedOrWrittenOff: 0 };
  for (const b of bills) {
    if (add(b.dueDate, grace) >= today) continue;
    if (b.status === "written_off" || (b.status === "disputed" && !b.paidOn)) { left.disputedOrWrittenOff++; continue; }
    // A bill with short terms is checked the day after it was issued.
    const day = [add(b.dueDate, -CHECK_DAYS), add(b.invoiceDate, 1)].sort()[1]!;
    if (b.paidOn !== null && b.paidOn < day) { left.paidBeforeCheck++; continue; }
    const known = recordOf.get(b.buyerId)!(b, day);
    const actualDaysLate = b.paidOn === null ? null : between(b.dueDate, b.paidOn);
    facts.push({ bill: b, day, ...known, late: actualDaysLate === null || actualDaysLate > grace, actualDaysLate });
  }
  return { facts, left };
}

/** The same bills with what the score would have said about each. */
export function replayPredictions(bills: PastBill[], reminders: PastReminder[], missed: MissedPromise[], s: ReplaySettings, today: string) {
  const { facts, left } = replayFacts(bills, reminders, missed, s, today);
  const checked = facts.map(({ bill: b, day, input, lastTimeDaysLate, late, actualDaysLate }): CheckedBill => {
    const { band, score, expectedDaysLate } = scoreLatePayment(input, s.latePay);
    return { id: b.id, number: b.number, buyerName: b.buyerName, dueDate: b.dueDate, checkedOn: day, band, score, expectedDaysLate, lastTimeDaysLate, late, actualDaysLate };
  });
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
