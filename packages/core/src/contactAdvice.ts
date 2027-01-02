/**
 * M79: would one more reminder today help, or hurt a good customer? Plain rules, each with its reason.
 *
 * This only advises the owner. What may be sent, and when, is still decided by the rules in invoiceReminders.ts.
 * The numbers below are first guesses to check with business owners, not findings.
 */

export const ADVICE_RULES = {
  /** How far back paid bills count, and how many days after the due date a payment is late (bank delays are not). */
  historyDays: 365,
  lateAfterDays: 3,
  /** Below this many paid bills there is nothing to judge by. */
  fewBills: 3,
  /** A loyal buyer: this many paid bills, none late, and the first delay is still fresh. */
  loyalBills: 5,
  freshDelayDays: 30,
  /** Missed promised dates in 90 days (M77) after which a person should look. */
  missedDates: 2,
  /** A reply that needs an answer counts this long. */
  replyDays: 14,
} as const;

/** What a buyer said that another reminder would ignore. */
export type ReplyKind = "paid_claim" | "dispute" | "callback" | "human" | "plan";

export interface ContactFacts {
  optedOut: boolean;
  /** The newest message or call in 7 days. Unsure: nobody knows whether it arrived. */
  last: { on: string; channel: string; unsure: boolean } | null;
  reply: { kind: ReplyKind; on: string } | null;
  missedDates: number;
  paidBills: number;
  lateBills: number;
  /** Of the oldest bill that is late now; 0 when none is. Bills on hold do not count. */
  overdueDays: number;
}

export type Approach = "stopped" | "held" | "unsure" | "reply" | "missed" | "limited" | "gentle" | "usual";

/** The first rule that fits decides, strongest hold first. */
export function approachTo(f: ContactFacts): Exclude<Approach, "held"> {
  const r = ADVICE_RULES;
  if (f.optedOut) return "stopped";
  if (f.last?.unsure) return "unsure";
  if (f.reply) return "reply";
  if (f.missedDates >= r.missedDates) return "missed";
  if (f.paidBills < r.fewBills) return "limited";
  if (f.paidBills >= r.loyalBills && f.lateBills === 0 && f.overdueDays > 0 && f.overdueDays <= r.freshDelayDays) return "gentle";
  return "usual";
}

/** A bill nobody should be reminded about now, and until when. A dispute has no end date, only the day it was opened. */
export interface Hold { bill: string; kind: "dispute" | "promise" | "plan" | "proof"; on: string }

/** Advice about certain bills: when every one of them is on hold, waiting comes before anything but a stop. */
export const approachFor = (a: { approach: Approach; holds: Hold[] }, bills: string[]): Approach =>
  a.approach !== "stopped" && bills.length > 0 && bills.every((b) => a.holds.some((h) => h.bill === b)) ? "held" : a.approach;
