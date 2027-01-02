import type { SoonerResult } from "../../../packages/core/src/paidSooner";
import { inr, pct } from "./format";
import type { Translate } from "./i18n";
import type { CashCycle } from "./ownerTypes";

/** M110's worked example. Made-up numbers, always shown with a label that says so. */
export const EXAMPLE = { sales: "3,65,00,000", days: "55", sooner: 10, rate: "14", cost: "", before: "", after: "" };

/** Both sides need enough paid bills and enough time, or quick payers alone would look like an improvement. */
export function compareCycle(cc: Pick<CashCycle, "before" | "since" | "minComparable" | "daysSinceStart" | "minDays">) {
  const enoughBills = Math.min(cc.before.invoicesPaid, cc.since.invoicesPaid) >= cc.minComparable;
  const enoughDays = cc.daysSinceStart >= cc.minDays;
  const sooner = enoughBills && enoughDays ? Math.round((cc.before.avgDaysToPay! - cc.since.avgDaysToPay!) * 10) / 10 : null;
  return { enoughBills, enoughDays, sooner };
}

/** What was measured, as lines to share: totals only, never a buyer, a bill or the business's name. */
export function measuredLines(cc: CashCycle, demo: boolean, t: Translate, date: (iso: string) => string): string[] {
  const lines = [t("MEASURED")];
  if (demo) lines.push(t("Demo data. These bills and payments are made up."));
  if (cc.remindersStartedOn === null) return [...lines, t("No comparison yet. No real reminder has been sent.")];
  const { sooner } = compareCycle(cc);
  const n = { before: cc.before.invoicesPaid, since: cc.since.invoicesPaid };
  const from = date(cc.remindersStartedOn);
  if (sooner === null) return [...lines, t("Too early to say if you are being paid sooner."),
    t("Paid bills so far: {before} before {from} and {since} since. This needs {min} on each side and {days} days.", { ...n, from, min: cc.minComparable, days: cc.minDays })];
  const pair = (a: string, b: string) => ({ a, b });
  return [...lines,
    t("Periods: the {days} days before {from}, and since then ({so} days).", { days: cc.beforeWindowDays, from, so: cc.daysSinceStart }),
    t("Paid bills counted: {before} before, {since} since.", n),
    t("Average days from bill to payment: {a} before, {b} since.", pair(cc.before.avgDaysToPay!.toFixed(1), cc.since.avgDaysToPay!.toFixed(1))),
    t("Paid on time: {a} before, {b} since.", pair(pct(cc.before.paidOnTimeShare), pct(cc.since.paidOnTimeShare))),
    t("Left out: unpaid bills. {n} are late now.", { n: cc.stillLate }),
    t("This compares two periods. It does not prove that reminders made the difference. Seasons, new buyers and your own calls matter too.")];
}

/** The estimate, as lines to share. Every assumption comes with it. */
export function estimateLines(v: { sales: string; days: string; sooner: number; rate: string }, r: SoonerResult, example: boolean, t: Translate): string[] {
  const money = (paise: number) => inr(Math.round(paise / 100));
  return [
    t("ESTIMATE, NOT A RESULT"),
    ...(example ? [t("Example numbers, not a real business.")] : []),
    t("If ₹{sales} of yearly credit sales were paid in {to} days instead of {days}:", { sales: v.sales.trim(), to: Math.round((Number(v.days) - v.sooner) * 100) / 100, days: v.days.trim() }),
    t("{amount} reaches the bank earlier, once. It is not profit.", { amount: money(r.released) }),
    ...(r.interest === null ? [] : [t("If all of it replaces a loan at {rate}%, about {amount} less interest a year.", { rate: v.rate.trim(), amount: money(r.interest) })]),
    ...(r.cost !== null ? [t("The product costs {amount} a year.", { amount: money(r.cost) })] : r.interest !== null ? [t("This is before the cost of the product.")] : []),
  ];
}
