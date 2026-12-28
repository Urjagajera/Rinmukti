/**
 * MSME invoice collections ("Smart collections for small businesses").
 *
 * The user is a small business chasing its own B2B customers (buyers). The goal is to act BEFORE
 * the due date, so the score predicts lateness from how the buyer has paid this seller in the past.
 * Rule-based: every point has a named reason, weights in config.
 *
 * Statutory helpers follow the MSMED Act 2006 (s.15 payment deadline, s.16 compound interest) and
 * flag Income Tax s.43B(h). They are estimates for reminders, not legal advice; verify the bank
 * rate and eligibility before relying on a figure.
 */

import type { Reason, RiskBand } from "./common";

export const LATE_PAY_RULE_VERSION = "late-pay-v1";

const DAY = 86_400_000;
const toMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const addDays = (iso: string, n: number) => new Date(toMs(iso) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((toMs(to) - toMs(from)) / DAY);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const round1 = (x: number) => Math.round(x * 10) / 10;

/** A past, fully paid invoice from the same buyer to this seller. */
export interface PaidInvoice {
  amount: number;
  dueDate: string; // YYYY-MM-DD
  paidDate: string; // date the last rupee was confirmed by the gateway / bank
  disputed: boolean;
  paidInParts: boolean;
}

export interface LatePayInput {
  invoiceAmount: number;
  dueDate: string;
  asOf: string;
  /** Buyer's paid invoices with this seller, oldest first. */
  history: PaidInvoice[];
  /** Other invoices from this buyer that are already past due today. */
  otherOverdueCount: number;
  /** Reminders ignored and promises broken on this buyer's recent invoices. */
  ignoredReminders: number;
  brokenPromises: number;
}

export interface LatePayConfig {
  weights: {
    avgDaysLate: number;
    alreadyOverdue: number; // this invoice is past due today (full points at overdueCapDays)
    lateShare: number;
    worseningTrend: number;
    otherOverdue: number;
    unusualSize: number;
    disputes: number;
    unresponsive: number; // points per ignored reminder / broken promise
    unresponsiveMax: number;
    thinHistory: number;
  };
  /** Only the latest N paid invoices count, so old habits fade. */
  historyWindow: number;
  avgDaysLateCap: number;
  overdueCapDays: number;
  trendCapDays: number;
  otherOverdueCap: number;
  /** Invoice is "unusually large" from this multiple of the buyer's median; full points at 2x this. */
  unusualSizeFrom: number;
  /** Fewer paid invoices than this = not enough history. */
  minHistory: number;
  /** Paid within this many days after due counts as on time. */
  graceDays: number;
  bands: { high: number; medium: number };
  /**
   * An unpaid invoice already this many days late is never shown below the band: past
   * `mediumAfterDays` at least MEDIUM, past `highAfterDays` HIGH, whatever the buyer's history.
   */
  overdueFloor: { mediumAfterDays: number; highAfterDays: number };
}

export const DEFAULT_LATE_PAY_CONFIG: LatePayConfig = {
  weights: {
    avgDaysLate: 30,
    alreadyOverdue: 15,
    lateShare: 15,
    worseningTrend: 10,
    otherOverdue: 15,
    unusualSize: 10,
    disputes: 8,
    unresponsive: 4,
    unresponsiveMax: 12,
    thinHistory: 10,
  },
  historyWindow: 12,
  avgDaysLateCap: 30,
  overdueCapDays: 30,
  trendCapDays: 15,
  otherOverdueCap: 3,
  unusualSizeFrom: 1.5,
  minHistory: 3,
  graceDays: 3,
  bands: { high: 55, medium: 30 },
  overdueFloor: { mediumAfterDays: 3, highAfterDays: 30 },
};

export interface LatePayResult {
  score: number;
  band: RiskBand;
  reasons: Reason[];
  /** Best guess at when the money arrives; null with no history at all. */
  expectedPayDate: string | null;
  /** Days after the due date that payment is expected (0 = on time). */
  expectedDaysLate: number | null;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

export function scoreLatePayment(input: LatePayInput, cfg: LatePayConfig = DEFAULT_LATE_PAY_CONFIG): LatePayResult {
  const w = cfg.weights;
  const reasons: Reason[] = [];
  const add = (factor: string, points: number, text: string) => {
    const p = round1(points);
    if (p > 0) reasons.push({ factor, points: p, text });
  };

  const hist = input.history.slice(-cfg.historyWindow);
  const late = hist.map((h) => daysBetween(h.dueDate, h.paidDate)); // negative = paid early

  if (hist.length > 0) {
    const avgLate = Math.max(0, mean(late));
    add("avg_days_late", w.avgDaysLate * clamp01(avgLate / cfg.avgDaysLateCap), `Pays ${Math.round(avgLate)} days late on average`);

    const lateCount = late.filter((d) => d > cfg.graceDays).length;
    add("late_share", w.lateShare * (lateCount / hist.length), `${lateCount} of last ${hist.length} invoices paid late`);

    if (hist.length >= 4) {
      const recent = mean(late.slice(-3));
      const earlier = mean(late.slice(0, -3));
      const worse = recent - earlier;
      add(
        "worsening_trend",
        w.worseningTrend * clamp01(worse / cfg.trendCapDays),
        `Paying ${Math.round(worse)} days slower on the last 3 invoices`,
      );
    }

    const usual = median(hist.map((h) => h.amount));
    const ratio = usual > 0 ? input.invoiceAmount / usual : 1;
    if (ratio >= cfg.unusualSizeFrom) {
      add(
        "unusual_size",
        w.unusualSize * clamp01((ratio - 1) / (2 * cfg.unusualSizeFrom - 1)),
        `Invoice is ${ratio.toFixed(1)}x this buyer's usual amount`,
      );
    }

    const disputes = hist.filter((h) => h.disputed).length;
    if (disputes > 0) {
      add("disputes", w.disputes * clamp01((disputes / hist.length) * 2), `${disputes} past invoice${disputes === 1 ? "" : "s"} disputed`);
    }
  }

  if (hist.length < cfg.minHistory) {
    add("thin_history", w.thinHistory, hist.length === 0 ? "New buyer: no payment history yet" : `Only ${hist.length} paid invoice${hist.length === 1 ? "" : "s"} so far`);
  }

  const overdueDays = daysBetween(input.dueDate, input.asOf);
  if (overdueDays > 0) {
    add(
      "already_overdue",
      w.alreadyOverdue * clamp01(overdueDays / cfg.overdueCapDays),
      `${overdueDays} day${overdueDays === 1 ? "" : "s"} past due already`,
    );
  }

  if (input.otherOverdueCount > 0) {
    add(
      "other_overdue",
      w.otherOverdue * clamp01(input.otherOverdueCount / cfg.otherOverdueCap),
      `${input.otherOverdueCount} other invoice${input.otherOverdueCount === 1 ? "" : "s"} from this buyer already overdue`,
    );
  }

  const unresponsive = input.ignoredReminders + input.brokenPromises;
  if (unresponsive > 0) {
    add(
      "unresponsive",
      Math.min(w.unresponsiveMax, unresponsive * w.unresponsive),
      [
        input.brokenPromises > 0 && `${input.brokenPromises} promised payment date${input.brokenPromises === 1 ? "" : "s"} missed`,
        input.ignoredReminders > 0 && `${input.ignoredReminders} reminder${input.ignoredReminders === 1 ? "" : "s"} ignored`,
      ].filter(Boolean).join(", ") + " recently",
    );
  }

  reasons.sort((a, b) => b.points - a.points);
  const score = Math.min(100, round1(reasons.reduce((s, r) => s + r.points, 0)));
  let band: RiskBand = score >= cfg.bands.high ? "HIGH" : score >= cfg.bands.medium ? "MEDIUM" : "LOW";

  // Expected lateness: recency-weighted mean of the last 6 (weights 1..6), never earlier than the due date.
  let expectedDaysLate: number | null = null;
  if (late.length > 0) {
    const last = late.slice(-6);
    const weights = last.map((_, i) => i + 1);
    const wSum = weights.reduce((a, b) => a + b, 0);
    expectedDaysLate = Math.max(0, Math.round(last.reduce((s, d, i) => s + d * weights[i]!, 0) / wSum));
  }

  // The points measure how badly a buyer pays, so a buyer who is always ten days late scores low. We still expect
  // that bill late, and a bill expected late is never "On track" (M54: without this, "same as last time" did better).
  if (band === "LOW" && expectedDaysLate !== null && expectedDaysLate > cfg.graceDays) {
    band = "MEDIUM";
    reasons.push({ factor: "expected_late", points: 0, text: `Expected about ${expectedDaysLate} days after the due date, going by recent bills` });
  }

  // A late invoice is late, however good the buyer's record: raise the band, say why, leave the score as is.
  const floor: RiskBand | null =
    overdueDays > cfg.overdueFloor.highAfterDays ? "HIGH" : overdueDays > cfg.overdueFloor.mediumAfterDays ? "MEDIUM" : null;
  const rank = { LOW: 0, MEDIUM: 1, HIGH: 2 } as const;
  if (floor && rank[floor] > rank[band]) {
    band = floor;
    reasons.unshift({
      factor: "overdue_floor",
      points: 0,
      text: `Already ${overdueDays} days late, so ${floor === "HIGH" ? "flagged" : "watched"} whatever the past record`,
    });
  }

  // Still unpaid today, so it cannot arrive before today.
  if (expectedDaysLate !== null) expectedDaysLate = Math.max(expectedDaysLate, daysBetween(input.dueDate, input.asOf));
  const expectedPayDate = expectedDaysLate === null ? null : addDays(input.dueDate, expectedDaysLate);

  return { score, band, reasons, expectedPayDate, expectedDaysLate };
}

// ---------------------------------------------------------------------------------------------
// Statutory leverage (MSMED Act 2006 s.15-16; Income-tax Act 2025 s.37(2)(g), which replaced s.43B(h) of
// the 1961 Act from 1 April 2026. Names like section43BhApplies keep the older, better-known number.)
// ---------------------------------------------------------------------------------------------

export type EnterpriseSize = "MICRO" | "SMALL" | "MEDIUM";

export interface StatutoryInput {
  /** Date the buyer accepted (or is deemed to have accepted) the goods or services. */
  acceptanceDate: string;
  /** Payment date in the written agreement, if any. */
  agreedDueDate: string | null;
  supplierSize: EnterpriseSize;
  supplierUdyamRegistered: boolean;
  /** Whether the tax rule covers trader suppliers is debated, so we never claim it for them. */
  supplierIsTrader: boolean;
}

export interface StatutoryResult {
  /** True when the MSMED Act payment protections apply to this supplier. */
  msmedApplies: boolean;
  /** Last lawful payment date: agreed date capped at 45 days, or 15 days with no agreement. */
  statutoryDueDate: string | null;
  /** True when the agreement asked for more than 45 days, so the law shortens it. */
  agreementCapped: boolean;
  /** True when the buyer loses the expense deduction if it pays after statutoryDueDate. */
  section43BhApplies: boolean;
  notes: string[];
}

export function statutoryTerms(i: StatutoryInput): StatutoryResult {
  const notes: string[] = [];
  const msmedApplies = i.supplierUdyamRegistered && i.supplierSize !== "MEDIUM";
  if (!i.supplierUdyamRegistered) notes.push("Supplier not Udyam-registered: MSMED payment protections do not apply");
  if (i.supplierSize === "MEDIUM") notes.push("Medium enterprises are not 'suppliers' under MSMED s.2(n)");
  if (!msmedApplies) {
    return { msmedApplies, statutoryDueDate: null, agreementCapped: false, section43BhApplies: false, notes };
  }

  const cap = addDays(i.acceptanceDate, 45);
  let statutoryDueDate: string;
  let agreementCapped = false;
  if (i.agreedDueDate === null) {
    statutoryDueDate = addDays(i.acceptanceDate, 15);
    notes.push("No written agreement: payment due within 15 days of acceptance");
  } else if (i.agreedDueDate > cap) {
    statutoryDueDate = cap;
    agreementCapped = true;
    notes.push("Agreed terms exceed 45 days: law caps them at 45 days from acceptance");
  } else {
    statutoryDueDate = i.agreedDueDate;
  }

  const section43BhApplies = !i.supplierIsTrader;
  if (i.supplierIsTrader) notes.push("Trader supplier: the s.37(2)(g) tax rule (earlier s.43B(h)) is not claimed, its application to traders is debated");
  return { msmedApplies, statutoryDueDate, agreementCapped, section43BhApplies, notes };
}

/**
 * MSMED s.16: compound interest with monthly rests at three times the RBI bank rate, from the day
 * after the statutory due date. Completed months compound; a part month accrues pro rata.
 * bankRatePercent must be the current notified RBI bank rate - pass it in, never hard-code it.
 */
export function msmedInterest(principal: number, statutoryDueDate: string, asOf: string, bankRatePercent: number): number {
  const daysLate = daysBetween(statutoryDueDate, asOf);
  if (daysLate <= 0 || principal <= 0) return 0;
  const monthly = (3 * bankRatePercent) / 100 / 12;
  const months = Math.floor(daysLate / 30);
  const rest = (daysLate % 30) / 30;
  const compounded = principal * (1 + monthly) ** months * (1 + monthly * rest);
  return Math.round((compounded - principal) * 100) / 100;
}

// ---------------------------------------------------------------------------------------------
// Reminder plan and cash-cycle metric
// ---------------------------------------------------------------------------------------------

export type ReminderTone = "FRIENDLY" | "FIRM" | "STATUTORY" | "ESCALATE";

export interface ReminderStep {
  date: string;
  offsetDays: number; // relative to the due date
  tone: ReminderTone;
  text: string;
}

/**
 * Riskier buyers hear from us earlier and more often; every step carries a UPI link. Each step
 * still goes through the frequency caps and quiet hours of the Compliance Gate before sending.
 * Escalation (MSME ODR portal case, TReDS offer) is suggested to the owner, never automatic.
 */
/** Default reminder schedule; each seller can change it (settings.ts, reminder_schedule). */
const DEFAULT_SCHEDULE: Record<RiskBand, Array<{ offsetDays: number; tone: Exclude<ReminderTone, "STATUTORY"> }>> = {
  LOW: [{ offsetDays: -3, tone: "FRIENDLY" }, { offsetDays: 0, tone: "FRIENDLY" }, { offsetDays: 5, tone: "FIRM" }, { offsetDays: 15, tone: "ESCALATE" }],
  MEDIUM: [
    { offsetDays: -5, tone: "FRIENDLY" }, { offsetDays: 0, tone: "FRIENDLY" }, { offsetDays: 3, tone: "FIRM" },
    { offsetDays: 10, tone: "FIRM" }, { offsetDays: 20, tone: "ESCALATE" },
  ],
  HIGH: [
    { offsetDays: -7, tone: "FRIENDLY" }, { offsetDays: -2, tone: "FRIENDLY" }, { offsetDays: 0, tone: "FIRM" },
    { offsetDays: 3, tone: "FIRM" }, { offsetDays: 7, tone: "FIRM" }, { offsetDays: 14, tone: "ESCALATE" },
  ],
};
export const DEFAULT_PLAN_SCHEDULE = DEFAULT_SCHEDULE;

export function planReminders(
  dueDate: string,
  band: RiskBand,
  statutoryDueDate: string | null,
  schedule: Record<RiskBand, Array<{ offsetDays: number; tone: Exclude<ReminderTone, "STATUTORY"> }>> = DEFAULT_SCHEDULE,
): ReminderStep[] {
  const text: Record<ReminderTone, string> = {
    FRIENDLY: "Gentle reminder with invoice copy and UPI link",
    FIRM: "Payment overdue: UPI link and request for a payment date",
    STATUTORY: "MSMED Act notice: statutory due date passed, interest at 3x bank rate is accruing",
    ESCALATE: "Suggest to owner: call the buyer, offer TReDS discounting, or prepare a case for the MSME ODR portal",
  };
  const steps: ReminderStep[] = schedule[band].map(({ offsetDays, tone }) => ({
    date: addDays(dueDate, offsetDays),
    offsetDays,
    tone,
    text: text[tone],
  }));
  if (statutoryDueDate) {
    const d = addDays(statutoryDueDate, 1);
    steps.push({ date: d, offsetDays: daysBetween(dueDate, d), tone: "STATUTORY", text: text.STATUTORY });
  }
  return steps.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** Days sales outstanding: receivables / credit sales x days in the period. */
export function dso(receivablesAtEnd: number, creditSalesInPeriod: number, periodDays: number): number {
  if (creditSalesInPeriod <= 0) return 0;
  return round1((receivablesAtEnd / creditSalesInPeriod) * periodDays);
}

/** Reads app_settings.late_pay_config; any missing or invalid value falls back to the default. */
export function parseLatePayConfig(value: unknown): LatePayConfig {
  const d = DEFAULT_LATE_PAY_CONFIG;
  if (!value || typeof value !== "object") return d;
  const v = value as Partial<Omit<LatePayConfig, "weights" | "bands" | "overdueFloor">> & {
    weights?: Partial<LatePayConfig["weights"]>;
    bands?: Partial<LatePayConfig["bands"]>;
    overdueFloor?: Partial<LatePayConfig["overdueFloor"]>;
  };
  const num = (x: unknown, fallback: number) => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : fallback);
  const pos = (x: unknown, fallback: number) => num(x, fallback) || fallback;
  const weights = Object.fromEntries(
    Object.entries(d.weights).map(([k, def]) => [k, num(v.weights?.[k as keyof LatePayConfig["weights"]], def)]),
  ) as LatePayConfig["weights"];
  return {
    weights,
    historyWindow: pos(v.historyWindow, d.historyWindow),
    avgDaysLateCap: pos(v.avgDaysLateCap, d.avgDaysLateCap),
    overdueCapDays: pos(v.overdueCapDays, d.overdueCapDays),
    trendCapDays: pos(v.trendCapDays, d.trendCapDays),
    otherOverdueCap: pos(v.otherOverdueCap, d.otherOverdueCap),
    unusualSizeFrom: Math.max(1.01, num(v.unusualSizeFrom, d.unusualSizeFrom)),
    minHistory: num(v.minHistory, d.minHistory),
    graceDays: num(v.graceDays, d.graceDays),
    bands: { high: num(v.bands?.high, d.bands.high), medium: num(v.bands?.medium, d.bands.medium) },
    overdueFloor: {
      mediumAfterDays: num(v.overdueFloor?.mediumAfterDays, d.overdueFloor.mediumAfterDays),
      highAfterDays: num(v.overdueFloor?.highAfterDays, d.overdueFloor.highAfterDays),
    },
  };
}
