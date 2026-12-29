/**
 * M81: would a small trained model warn better than the current rules? An offline comparison only.
 * Nothing in the product imports this file. The result and the decision are in docs/model-decision.md.
 */
import { scoreLatePayment, type BillFacts, type LatePayConfig, type LatePayInput } from "@rinmukti/core";
import { EVALUATION, evaluationFacts, REPLAY_SETTINGS } from "./evaluation";
import { rng } from "./rng";

/** Learn from the oldest bills, choose the cut-off on the next ones, judge on the last ones. Bills across a border are left out. */
export const PERIODS = { learnUntil: "2026-10-01", judgeFrom: "2026-11-01" } as const;

/** Agreed before the first run. A model has to reach all of it to be worth a trial with real, permitted data. */
export const PASS_MARK = {
  /** Late bills, and bills paid on time, that a model needs to learn from. */
  leastOfEach: 30,
  /** More late bills caught in every 100 than the rules catch, with the whole 95% range above zero. */
  moreCaught: 0.05,
  /** Share of its warnings that may be wrong when the cut-off is chosen. When judged: no more than the rules. */
  wrongAtMost: 0.1,
} as const;

export type Example = Pick<BillFacts, "input" | "late" | "lastTimeDaysLate">;
export interface Model { mean: number[]; spread: number[]; weights: number[]; base: number }
/** With the chance from which it warns. Without a model the rules decide. */
export interface Tuned { model: Model | null; from: number }

const DAY = 86_400_000;
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const middle = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1]!;

export const FACTS = ["days late on average", "share paid late", "days late last time", "getting slower", "size against usual", "share disputed", "other bills overdue"];
/** The facts the rules use too, as numbers. Null for a buyer with nothing paid yet, or when a fact cannot be read. */
export function numbers({ history, invoiceAmount, otherOverdueCount }: LatePayInput): number[] | null {
  const paid = history.slice(-12);
  if (!paid.length) return null;
  const late = paid.map((h) => (Date.parse(h.paidDate) - Date.parse(h.dueDate)) / DAY);
  const x = [
    mean(late), mean(late.map((d) => Number(d > REPLAY_SETTINGS.latePay.graceDays))), late.at(-1)!,
    late.length > 3 ? mean(late.slice(-3)) - mean(late.slice(0, -3)) : 0,
    invoiceAmount / middle(paid.map((h) => h.amount)), mean(paid.map((h) => Number(h.disputed))), otherOverdueCount,
  ];
  return x.every(Number.isFinite) ? x : null;
}

/** Logistic regression by plain gradient descent: the same bills always give the same model. Null with too little to learn from. */
export function trainModel(examples: Example[]): Model | null {
  const rows = examples.flatMap((e) => { const x = numbers(e.input); return x ? [{ x, y: Number(e.late) }] : []; });
  const late = rows.filter((r) => r.y).length;
  if (Math.min(late, rows.length - late) < PASS_MARK.leastOfEach) return null;
  const columns = FACTS.map((_, k) => rows.map((r) => r.x[k]!));
  const m = columns.map(mean);
  const spread = columns.map((c, k) => Math.sqrt(mean(c.map((v) => (v - m[k]!) ** 2))) || 1); // a fact that never changes teaches nothing
  const scaled = rows.map((r) => ({ x: r.x.map((v, k) => (v - m[k]!) / spread[k]!), y: r.y }));
  const weights = FACTS.map(() => 0);
  let base = 0;
  for (let round = 0; round < 1500; round++) {
    const step = weights.map((w) => 0.01 * w); // keeps weights small, so a few bills cannot swing the model
    let baseStep = 0;
    for (const { x, y } of scaled) {
      const miss = sigmoid(base + dot(weights, x)) - y;
      baseStep += miss / scaled.length;
      x.forEach((v, k) => (step[k]! += (miss * v) / scaled.length));
    }
    base -= 0.5 * baseStep;
    step.forEach((s, k) => (weights[k]! -= 0.5 * s));
  }
  return { mean: m, spread, weights, base };
}
const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));
const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i]!, 0);

/** How likely the model finds it that this bill is paid late. Null when the rules have to decide. */
export function chance(m: Model, input: LatePayInput): number | null {
  const x = numbers(input);
  return x && sigmoid(m.base + dot(m.weights, x.map((v, k) => (v - m.mean[k]!) / m.spread[k]!)));
}

const ruleWarns = (input: LatePayInput, rules: LatePayConfig) => scoreLatePayment(input, rules).band !== "LOW";
export function warns({ model, from }: Tuned, input: LatePayInput, rules: LatePayConfig): { warn: boolean; by: "model" | "rules" } {
  const p = model && chance(model, input);
  return p === null ? { warn: ruleWarns(input, rules), by: "rules" } : { warn: p >= from, by: "model" };
}

/** The lowest cut-off that keeps wrong warnings within the limit on the bills it is chosen on. */
function tune(model: Model | null, examples: Example[]): Tuned {
  if (!model) return { model, from: 1 };
  const seen = examples.flatMap((e) => { const p = chance(model, e.input); return p === null ? [] : [{ p, late: e.late }]; }).sort((a, b) => b.p - a.p);
  let from = 0.5, wrong = 0;
  seen.forEach((b, i) => {
    if (!b.late) wrong++;
    if (seen[i + 1]?.p !== b.p && wrong / (i + 1) <= PASS_MARK.wrongAtMost) from = b.p;
  });
  return { model, from };
}

type Facts = ReturnType<typeof evaluationFacts>;
const known = (f: BillFacts, by: string) => new Date(Date.parse(f.bill.dueDate) + REPLAY_SETTINGS.latePay.graceDays * DAY).toISOString().slice(0, 10) < by;
const learn = (facts: BillFacts[]) => tune(
  trainModel(facts.filter((f) => known(f, PERIODS.learnUntil))),
  facts.filter((f) => f.day >= PERIODS.learnUntil && known(f, PERIODS.judgeFrom)),
);

export type Method = "guess" | "rules" | "own" | "shared";
export interface Result { warned: number; wrong: number; caught: number; byModel: number }

/**
 * Four methods on the same later bills of the fixed set. "own": each business learns only from its own bills.
 * "shared": one model from 20 other businesses, which real businesses would have to agree to.
 */
export function compareMethods(set: Facts = evaluationFacts(), others: Facts = evaluationFacts(EVALUATION.firstSeed + 1000)) {
  const rules = REPLAY_SETTINGS.latePay;
  const shared = learn(others.flatMap((b) => b.facts));
  const own = set.map((b) => learn(b.facts));
  const judged = set.flatMap((b, i) => b.facts.filter((f) => f.day >= PERIODS.judgeFrom).map((f) => ({
    late: f.late, isNew: f.lastTimeDaysLate === null, buyer: `${b.seed}/${f.bill.buyerId}`,
    says: {
      guess: { warn: (f.lastTimeDaysLate ?? 0) > rules.graceDays, by: "rules" }, rules: { warn: ruleWarns(f.input, rules), by: "rules" },
      own: warns(own[i]!, f.input, rules), shared: warns(shared, f.input, rules),
    } satisfies Record<Method, { warn: boolean; by: string }>,
  })));
  const result = (m: Method): Result => {
    const flagged = judged.filter((b) => b.says[m].warn);
    return { warned: flagged.length, wrong: flagged.filter((b) => !b.late).length, caught: flagged.filter((b) => b.late).length, byModel: judged.filter((b) => b.says[m].by === "model").length };
  };
  const late = judged.filter((b) => b.late).length;
  return {
    models: { own, shared }, bills: judged.length, late,
    newBuyers: { bills: judged.filter((b) => b.isNew).length, late: judged.filter((b) => b.isNew && b.late).length },
    results: { guess: result("guess"), rules: result("rules"), own: result("own"), shared: result("shared") } satisfies Record<Method, Result>,
    range: { own: range(judged, "own"), shared: range(judged, "shared") },
  };
}

/** 95% range of the extra share of late bills caught over the rules. Buyers are redrawn whole: one buyer's bills are alike. */
function range(judged: Array<{ late: boolean; buyer: string; says: Record<Method, { warn: boolean }> }>, m: Method): [number, number] {
  const buyers = new Map<string, { late: number; more: number }>();
  for (const b of judged) if (b.late) {
    const t = buyers.get(b.buyer) ?? { late: 0, more: 0 };
    buyers.set(b.buyer, { late: t.late + 1, more: t.more + Number(b.says[m].warn) - Number(b.says.rules.warn) });
  }
  const all = [...buyers.values()], r = rng(81);
  const draws = Array.from({ length: 2000 }, () => {
    let late = 0, more = 0;
    for (let i = 0; i < all.length; i++) { const b = r.pick(all); late += b.late; more += b.more; }
    return more / late;
  }).sort((a, b) => a - b);
  return [draws[50]!, draws[1949]!];
}

export const passes = ({ late, results: { rules }, results, range }: ReturnType<typeof compareMethods>, m: "own" | "shared") =>
  (results[m].caught - rules.caught) / late >= PASS_MARK.moreCaught && range[m][0] > 0 && results[m].wrong / results[m].warned <= rules.wrong / rules.warned;
