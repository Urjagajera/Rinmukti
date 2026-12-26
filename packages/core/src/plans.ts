/**
 * M64: what Rinmukti itself costs a business, and how much it may use.
 *
 * Nothing here takes money. The prices are proposals to check with pilot owners, and no payment company is connected.
 * The rules below are what a real one would have to follow: a plan starts only when a payment is reported, a report
 * counts once and an old one changes nothing, and used-up units stop. There is never a charge for going over.
 */
export const PLANS = {
  PILOT: { price: 0, calls: 20, emails: 300 },
  STARTER: { price: 499, calls: 40, emails: 1000 },
  GROWTH: { price: 1499, calls: 150, emails: 5000 },
} as const;
export type PlanId = keyof typeof PLANS;
export const PLAN_IDS = Object.keys(PLANS) as PlanId[];
/** Days a plan stays on after a renewal payment fails, so the owner can put it right. */
export const GRACE_DAYS = 7;

export interface PlanState {
  /** The plan last paid for, until `until` (the day of the next charge). PILOT has no end. */
  plan: PlanId;
  from: string | null;
  until: string | null;
  /** What the owner agreed should follow on `until`. Null: the same again. PILOT: it ends, with no charge. */
  next: PlanId | null;
  /** Agreed, and waiting for its first payment. */
  pending: PlanId | null;
  failed: boolean;
}
export const NO_PLAN: PlanState = { plan: "PILOT", from: null, until: null, next: null, pending: null, failed: false };

const addDay = (iso: string, n: number) => new Date(Date.parse(iso) + n * 86_400_000).toISOString().slice(0, 10);
/** The same day a month later, or the last day of a shorter month. */
export function monthAfter(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d, last))).toISOString().slice(0, 10);
}

/** The plan whose allowance counts today. */
export function planToday(s: PlanState, today: string): PlanId {
  if (!s.until || today < s.until) return s.plan;
  const following = s.next ?? s.plan;
  if (following === "PILOT" || today >= addDay(s.until, GRACE_DAYS)) return "PILOT";
  return PLANS[following].price < PLANS[s.plan].price ? following : s.plan;
}

/** The next charge the owner has agreed to, if any. */
export function nextCharge(s: PlanState, today: string): { on: string; plan: PlanId; amount: number } | null {
  if (s.pending) return { on: today, plan: s.pending, amount: PLANS[s.pending].price };
  if (!s.until || planToday(s, today) === "PILOT") return null;
  const plan = s.next ?? s.plan;
  return plan === "PILOT" ? null : { on: s.until, plan, amount: PLANS[plan].price };
}

/** The owner picks a plan. Dearer waits for its payment; cheaper or none starts when the paid month is over. */
export function choosePlan(s: PlanState, plan: PlanId, today: string): PlanState {
  const now = planToday(s, today);
  if (now === "PILOT") return plan === "PILOT" ? NO_PLAN : { ...NO_PLAN, pending: plan };
  if (plan === s.plan) return { ...s, next: null, pending: null };
  return PLANS[plan].price > PLANS[s.plan].price ? { ...s, pending: plan } : { ...s, next: plan, pending: null };
}

/** What a payment company would report about one charge. */
export interface PlanEvent { kind: "paid" | "failed"; plan: PlanId; from: string; until: string }

/** Null when the report is about a plan or month that is no longer the question: it then changes nothing. */
export function applyPlanEvent(s: PlanState, e: PlanEvent): PlanState | null {
  const first = s.pending === e.plan;
  const renewal = !first && s.until === e.from && (s.next ?? s.plan) === e.plan;
  if (!first && !renewal) return null;
  if (e.kind === "paid") return { plan: e.plan, from: e.from, until: e.until, next: null, pending: null, failed: false };
  // An upgrade that was not paid leaves the plan already paid for as it was.
  return first ? { ...s, pending: null, failed: true } : { ...s, failed: true };
}
