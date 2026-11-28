/**
 * Explainable, rule-based risk scoring (the PS allows rule-based or AI; rules are easier to
 * defend and review). Every point in the score comes from a named factor, so a manager can see
 * exactly why a case ranks where it does. Weights live in configuration, not code, so the
 * learning loop can later propose changes that a manager approves.
 *
 * Higher score = higher risk that the borrower will not pay without intervention.
 */

import { classifySma, type SmaBucket } from "./classification";

export const RISK_RULE_VERSION = "risk-v2";

export interface RiskInput {
  dpd: number;
  missedEmis: number;
  overdueAmount: number;
  emiAmount: number;
  /** Days between the last payment and the snapshot date; null when no payment since disbursal. */
  daysSinceLastPayment: number | null;
  /** Number of EMIs paid since disbursal (0 or 1 = early delinquency). */
  emisPaid: number;
  /** Promises to pay that the borrower did not keep (from later modules). */
  brokenPromises: number;
  /** Sentiment of the latest borrower note in [-1, 1] (from later modules); null when unknown. */
  sentiment: number | null;
  /** NPA threshold in days (90 for banks; NBFCs per their applicable norm). Defaults to 90. */
  npaDpdThreshold?: number;
}

export interface RiskConfig {
  weights: {
    dpd: number; // max points for days past due, reached at NPA (see DPD_BUCKET_SHARE)
    missedEmis: number; // max points for missed EMIs (scaled to missedEmisCap)
    paymentRecency: number; // max points for time since last payment
    earlyDelinquency: number; // flat points when 0-1 EMIs were ever paid
    brokenPromise: number; // points per broken promise
    brokenPromiseMax: number;
    negativeSentiment: number; // max points for fully negative sentiment
  };
  missedEmisCap: number;
  recencyCapDays: number;
  bands: { high: number; medium: number }; // score >= high -> HIGH, >= medium -> MEDIUM
  /** Medium-risk cases with at least this much overdue go to the field (a visit pays for itself). */
  mediumFieldOverdueAmount: number;
  /** Accounts in this SMA bucket or worse always get a field visit, whatever their score. */
  fieldFromBucket: SmaBucket;
}

export const DEFAULT_RISK_CONFIG: RiskConfig = {
  weights: {
    dpd: 35,
    missedEmis: 15,
    paymentRecency: 20,
    earlyDelinquency: 10,
    brokenPromise: 8,
    brokenPromiseMax: 16,
    negativeSentiment: 10,
  },
  missedEmisCap: 6,
  recencyCapDays: 180,
  bands: { high: 60, medium: 35 },
  mediumFieldOverdueAmount: 25000,
  fieldFromBucket: "SMA_2",
};

/**
 * Share of the DPD weight earned in each RBI bucket. Risk steps up at each bucket boundary
 * instead of growing linearly, because that is how lenders provision and escalate:
 * SMA-0 grows from 0 to 0.3 across days 1-30, then SMA-1 = 0.45, SMA-2 = 0.7, NPA = 1.
 */
export const DPD_BUCKET_SHARE: Record<SmaBucket, number> = { SMA_0: 0.3, SMA_1: 0.45, SMA_2: 0.7, NPA: 1 };
const BUCKET_LABEL: Record<SmaBucket, string> = { SMA_0: "SMA-0", SMA_1: "SMA-1", SMA_2: "SMA-2", NPA: "NPA" };
const BUCKET_ORDER: SmaBucket[] = ["SMA_0", "SMA_1", "SMA_2", "NPA"];

export type RiskBand = "LOW" | "MEDIUM" | "HIGH";
export type Channel = "FIELD" | "DIGITAL";

export interface Reason {
  factor: string;
  points: number;
  text: string;
}

export interface RiskResult {
  score: number;
  band: RiskBand;
  reasons: Reason[]; // largest contribution first
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const round1 = (x: number) => Math.round(x * 10) / 10;

export function scoreRisk(input: RiskInput, cfg: RiskConfig = DEFAULT_RISK_CONFIG): RiskResult {
  const w = cfg.weights;
  const reasons: Reason[] = [];
  const add = (factor: string, points: number, text: string) => {
    const p = round1(points);
    if (p > 0) reasons.push({ factor, points: p, text });
  };

  const bucket = classifySma(input.dpd, input.npaDpdThreshold ?? 90);
  const dpdShare = bucket === "SMA_0" ? DPD_BUCKET_SHARE.SMA_0 * clamp01(input.dpd / 30) : DPD_BUCKET_SHARE[bucket];
  add("dpd", w.dpd * dpdShare, `${input.dpd} days past due (${BUCKET_LABEL[bucket]})`);
  add(
    "missed_emis",
    w.missedEmis * clamp01(input.missedEmis / cfg.missedEmisCap),
    `${input.missedEmis} EMI${input.missedEmis === 1 ? "" : "s"} missed`,
  );
  if (input.daysSinceLastPayment === null) {
    add("payment_recency", w.paymentRecency, "No payment received since disbursal");
  } else {
    add(
      "payment_recency",
      w.paymentRecency * clamp01(input.daysSinceLastPayment / cfg.recencyCapDays),
      `Last payment ${input.daysSinceLastPayment} days ago`,
    );
  }
  if (input.emisPaid <= 1) {
    add(
      "early_delinquency",
      w.earlyDelinquency,
      input.emisPaid === 0 ? "Defaulted from the first EMI" : "Only 1 EMI paid before falling behind",
    );
  }
  if (input.brokenPromises > 0) {
    add(
      "broken_promises",
      Math.min(w.brokenPromiseMax, input.brokenPromises * w.brokenPromise),
      `${input.brokenPromises} promise${input.brokenPromises === 1 ? "" : "s"} to pay broken`,
    );
  }
  if (input.sentiment !== null && input.sentiment < 0) {
    add("sentiment", w.negativeSentiment * clamp01(-input.sentiment), "Latest borrower note is negative");
  }

  reasons.sort((a, b) => b.points - a.points);
  const score = Math.min(100, round1(reasons.reduce((s, r) => s + r.points, 0)));
  const band: RiskBand = score >= cfg.bands.high ? "HIGH" : score >= cfg.bands.medium ? "MEDIUM" : "LOW";
  return { score, band, reasons };
}

export interface ChannelDecision {
  channel: Channel;
  reason: string;
}

/** PS: high-risk cases go to field agents, low-risk cases to the digital self-cure track. */
export function decideChannel(
  risk: Pick<RiskResult, "band">,
  overdueAmount: number,
  cfg: RiskConfig = DEFAULT_RISK_CONFIG,
  smaBucket?: SmaBucket,
): ChannelDecision {
  if (risk.band === "HIGH") return { channel: "FIELD", reason: "High risk: needs a field visit" };
  if (smaBucket && BUCKET_ORDER.indexOf(smaBucket) >= BUCKET_ORDER.indexOf(cfg.fieldFromBucket)) {
    return {
      channel: "FIELD",
      reason: `${BUCKET_LABEL[smaBucket]} account: policy sends ${BUCKET_LABEL[cfg.fieldFromBucket]} and worse to the field`,
    };
  }
  if (risk.band === "LOW") return { channel: "DIGITAL", reason: "Low risk: digital reminder and payment link" };
  if (overdueAmount >= cfg.mediumFieldOverdueAmount) {
    return {
      channel: "FIELD",
      reason: `Medium risk with ₹${formatInr(overdueAmount)} overdue (field threshold ₹${formatInr(cfg.mediumFieldOverdueAmount)})`,
    };
  }
  return { channel: "DIGITAL", reason: "Medium risk, small overdue: try digital first" };
}

export interface PriorityResult {
  priority: number;
  boosts: Reason[];
}

/**
 * Work-queue priority = risk score + boosts. Boosts are explained like risk reasons:
 * - bucket urgency: an account within 5 days of rolling into the next SMA bucket, or into NPA,
 *   is worth acting on now (NPA means provisioning and a credit-bureau hit for the borrower);
 * - exposure: more money overdue ranks higher, on a log scale so large loans don't swamp the queue.
 */
export function computePriority(
  risk: Pick<RiskResult, "score">,
  input: Pick<RiskInput, "dpd" | "overdueAmount">,
  npaDpdThreshold = 90,
): PriorityResult {
  const boosts: Reason[] = [];
  const toNpa = npaDpdThreshold - input.dpd;
  if (toNpa >= 0 && toNpa < 5) {
    boosts.push({ factor: "npa_urgency", points: 15, text: `Becomes NPA in ${toNpa + 1} day${toNpa === 0 ? "" : "s"}` });
  } else {
    for (const edge of [30, 60]) {
      const left = edge - input.dpd;
      if (left >= 0 && left < 5) {
        boosts.push({
          factor: "bucket_urgency",
          points: 8,
          text: `Moves to ${edge === 30 ? "SMA-1" : "SMA-2"} in ${left + 1} day${left === 0 ? "" : "s"}`,
        });
      }
    }
  }
  const exposure = round1(Math.min(15, Math.max(0, (Math.log10(Math.max(1, input.overdueAmount)) - 3) * 7.5)));
  if (exposure > 0) {
    boosts.push({ factor: "exposure", points: exposure, text: `₹${formatInr(input.overdueAmount)} overdue` });
  }
  const priority = round1(risk.score + boosts.reduce((s, b) => s + b.points, 0));
  return { priority, boosts };
}

/** Indian digit grouping: 1234567 -> 12,34,567 */
export function formatInr(n: number): string {
  return Math.round(n).toLocaleString("en-IN");
}

export function parseRiskConfig(value: unknown): RiskConfig {
  if (!value || typeof value !== "object") return DEFAULT_RISK_CONFIG;
  const v = value as Partial<RiskConfig>;
  const num = (x: unknown, fallback: number) => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : fallback);
  const d = DEFAULT_RISK_CONFIG;
  const w = (v.weights ?? {}) as Partial<RiskConfig["weights"]>;
  return {
    weights: {
      dpd: num(w.dpd, d.weights.dpd),
      missedEmis: num(w.missedEmis, d.weights.missedEmis),
      paymentRecency: num(w.paymentRecency, d.weights.paymentRecency),
      earlyDelinquency: num(w.earlyDelinquency, d.weights.earlyDelinquency),
      brokenPromise: num(w.brokenPromise, d.weights.brokenPromise),
      brokenPromiseMax: num(w.brokenPromiseMax, d.weights.brokenPromiseMax),
      negativeSentiment: num(w.negativeSentiment, d.weights.negativeSentiment),
    },
    missedEmisCap: num(v.missedEmisCap, d.missedEmisCap) || d.missedEmisCap,
    recencyCapDays: num(v.recencyCapDays, d.recencyCapDays) || d.recencyCapDays,
    bands: {
      high: num(v.bands?.high, d.bands.high),
      medium: num(v.bands?.medium, d.bands.medium),
    },
    mediumFieldOverdueAmount: num(v.mediumFieldOverdueAmount, d.mediumFieldOverdueAmount),
    fieldFromBucket: BUCKET_ORDER.includes(v.fieldFromBucket as SmaBucket) ? (v.fieldFromBucket as SmaBucket) : d.fieldFromBucket,
  };
}
