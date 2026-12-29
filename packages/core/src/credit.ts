/** M24 seller-local trade credit indicators. Monetary inputs and outputs are integer paise. */
export interface CreditFacts {
  outstanding: number;
  overdue: number;
  disputed: number;
  oldestDays: number;
  brokenDates: number;
  // Up to six qualifying payments, most recent first.
  history: { bill: string; amount: number; lateness: number; paid: string }[];
  ownerLimit: number | null;
}

/** Cut-offs each business can change. The defaults are the values used before they could be. */
export interface CreditRules {
  /** From this score the full typical bill is suggested; from fairScore, half of it. */
  goodScore: number;
  fairScore: number;
  /** An undisputed bill this many days late, or this many missed dates in 90 days, suggests no further credit. */
  lateAfterDays: number;
  missedDates: number;
  /** Rupees suggested for a buyer with fewer than three paid bills; 0 = no suggestion. */
  newBuyerLimit: number;
}
export const DEFAULT_CREDIT_RULES: CreditRules = { goodScore: 80, fairScore: 60, lateAfterDays: 30, missedDates: 2, newBuyerLimit: 0 };

/** Average days late over the latest three settled bills and the three before. Null until both groups exist. */
export function paymentTrend(history: CreditFacts["history"]) {
  if (history.length < 6) return null;
  const avg = (start: number) => history.slice(start, start + 3).reduce((sum, h) => sum + h.lateness, 0) / 3;
  const recent = avg(0), before = avg(3), change = recent - before;
  return { recent: Math.round(recent), before: Math.round(before), direction: change >= 7 ? "slower" : change <= -7 ? "faster" : "steady" } as const;
}

export function creditProfile(f: CreditFacts, rules: CreditRules = DEFAULT_CREDIT_RULES) {
  const n = f.history.length;
  const late = f.history.filter((h) => h.lateness > 0).length;
  const factors = [
    { label: `${late} of ${n} settled bills paid late`, points: n ? Math.round((50 * late) / n) : 0 },
    {
      label: f.oldestDays
        ? `Oldest unpaid bill outside review is ${f.oldestDays} days late`
        : "No overdue bills outside review",
      points: Math.min(30, f.oldestDays),
    },
    { label: `${f.brokenDates} missed payment dates in 90 days`, points: Math.min(20, f.brokenDates * 10) },
  ];
  const score = n < 3 ? null : 100 - factors.reduce((sum, p) => sum + p.points, 0);
  const warnings: string[] = [];
  const trend = paymentTrend(f.history);
  if (trend?.direction === "slower")
    warnings.push(
      `Average delay rose from ${trend.before} to ${trend.recent} days across the last two groups of three bills.`,
    );
  if (n >= 3 && late * 2 >= n) warnings.push("At least half the recent settled bills were paid late.");
  if (f.oldestDays >= rules.lateAfterDays) warnings.push(`An undisputed balance is at least ${rules.lateAfterDays} days overdue.`);
  if (f.brokenDates >= rules.missedDates) warnings.push("Multiple payment dates missed in 90 days.");
  if (f.disputed > 0) warnings.push("Disputed amounts count toward exposure. Review them before extending credit.");
  const amounts = f.history.map((h) => h.amount).sort((a, b) => a - b);
  const median = n < 3 ? null : Math.floor((amounts[Math.floor((n - 1) / 2)]! + amounts[Math.floor(n / 2)]!) / 2);
  const highRisk = f.oldestDays >= rules.lateAfterDays || f.brokenDates >= rules.missedDates;
  const percent = score === null ? null : highRisk || score < rules.fairScore ? 0 : score < rules.goodScore ? 50 : 100;
  // Too little history for a score: the owner's amount for new buyers, unless this one is already in trouble.
  const starter = rules.newBuyerLimit > 0 ? (highRisk ? 0 : rules.newBuyerLimit * 100) : null;
  const suggested = median === null || percent === null ? starter : Math.floor(median * (percent / 100));
  const limit = f.ownerLimit ?? suggested;
  if (limit !== null && f.outstanding > limit) warnings.push("Outstanding balance exceeds the working limit.");
  const available = limit === null ? null : Math.max(0, limit - f.outstanding);
  return { ...f, score, factors, warnings, median, percent, suggested, limit, available };
}
export type CreditProfile = ReturnType<typeof creditProfile>;

export function orderPreview(profile: Pick<CreditProfile, "outstanding" | "available">, order: number) {
  if (!Number.isSafeInteger(order) || order <= 0 || !Number.isSafeInteger(profile.outstanding + order))
    throw new RangeError("Enter a valid order amount.");
  const gross = profile.outstanding + order;
  if (profile.available === null) return { gross, advance: null, exposure: null };
  const advance = Math.max(0, order - profile.available);
  return { gross, advance, exposure: gross - advance };
}

export function parseCreditAmount(value: string) {
  const cleaned = value.trim().replace(/^₹\s*/, "");
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d{1,2})?$/.test(cleaned)) return null;
  const [major, minor = ""] = cleaned.replaceAll(",", "").split(".");
  const paise = Number(major) * 100 + Number(minor.padEnd(2, "0"));
  return Number.isSafeInteger(paise) && paise <= 99_999_999_999_999 ? paise : null;
}
