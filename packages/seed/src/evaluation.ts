/**
 * M74: one fixed set of generated bills for judging predictions, so that every method is judged on the same ones.
 *
 * It was fixed before any result on it was seen. Do not change it to get better numbers: a rule or model is chosen
 * on other bills, and measured here once.
 */
import { DEFAULT_SELLER_SETTINGS, replayFacts, replayPredictions, type PastBill } from "@rinmukti/core";
import { generateInvoices, type InvoiceCsvRow } from "./invoices";

export const EVALUATION = { asOf: "2026-12-25", businesses: 20, buyersEach: 40, firstSeed: 1001 } as const;

const { latePay, collections } = DEFAULT_SELLER_SETTINGS;
/** The rules a new business starts with. */
export const REPLAY_SETTINGS = { latePay, ignoredReminder: collections.ignoredReminder };

/** Bills as the database hands them to the replay. Nothing was sent or promised in generated books. */
export const pastBills = (rows: InvoiceCsvRow[]): PastBill[] => rows.map((r, i) => ({
  id: i + 1, number: r.invoice_number, buyerId: Number(r.buyer_code.slice(1)), buyerName: r.buyer_name, invoiceDate: r.invoice_date, dueDate: r.due_date,
  amount: Number(r.amount), status: r.paid_on ? "paid" : Number(r.amount_paid) > 0 ? "part_paid" : "open", paidOn: r.paid_on || null,
  disputedInPast: r.disputed === "yes", payments: r.paid_on ? [{ on: r.paid_on, amount: Number(r.amount) }] : [],
}));

/** One entry per made-up business. Buyers of different businesses never share a history. */
const businesses = (firstSeed: number) => Array.from({ length: EVALUATION.businesses }, (_, k) => {
  const seed = firstSeed + k;
  return { seed, bills: pastBills(generateInvoices(EVALUATION.buyersEach, seed, EVALUATION.asOf).rows) };
});
export const evaluationSet = () => businesses(EVALUATION.firstSeed).map((b) => ({ ...b, ...replayPredictions(b.bills, [], [], REPLAY_SETTINGS, EVALUATION.asOf) }));
/** M81: the same bills as facts, for a method other than the score. Other seeds give other businesses, to learn from. */
export const evaluationFacts = (firstSeed: number = EVALUATION.firstSeed) =>
  businesses(firstSeed).map((b) => ({ ...b, ...replayFacts(b.bills, [], [], REPLAY_SETTINGS, EVALUATION.asOf) }));
