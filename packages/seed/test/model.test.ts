import { DEFAULT_LATE_PAY_CONFIG, type LatePayInput } from "@rinmukti/core";
import { describe, expect, it } from "vitest";
import { chance, compareMethods, passes, PASS_MARK, PERIODS, trainModel, warns, type Example } from "../src/model";
import { evaluationFacts } from "../src/evaluation";

const input = (lateDays: number[], more: Partial<LatePayInput> = {}): LatePayInput => ({
  invoiceAmount: 1000, dueDate: "2026-10-20", asOf: "2026-10-13", otherOverdueCount: 0, ignoredReminders: 0, brokenPromises: 0,
  history: lateDays.map((d, i) => {
    const due = Date.UTC(2026, 5, 1 + i * 14);
    return { amount: 1000, dueDate: new Date(due).toISOString().slice(0, 10), paidDate: new Date(due + d * 86_400_000).toISOString().slice(0, 10), disputed: false, paidInParts: false };
  }),
  ...more,
});
const bill = (late: boolean, days: number[]): Example => ({ input: input(days), late, lastTimeDaysLate: days.at(-1) ?? null });
const learn = Array.from({ length: 80 }, (_, i) => (i % 2 ? bill(true, [12 + (i % 5), 15, 18]) : bill(false, [0, i % 3, 0])));

describe("M81: a small trained model, for comparison only", () => {
  it("learns a clear habit, and gives the same model every time", () => {
    const m = trainModel(learn)!;
    expect(chance(m, input([14, 16, 15]))).toBeGreaterThan(0.9);
    expect(chance(m, input([0, 1, 0]))).toBeLessThan(0.1);
    expect(trainModel(learn)).toEqual(m);
  });

  it("falls back to the rules without enough bills, history or usable facts", () => {
    expect(trainModel(learn.slice(0, 2 * PASS_MARK.leastOfEach - 2))).toBeNull();
    expect(trainModel(learn.map((b) => ({ ...b, late: true })))).toBeNull(); // nothing to tell apart
    const m = trainModel(learn)!, rules = DEFAULT_LATE_PAY_CONFIG;
    // No model, a new buyer, and past amounts that are missing: each time the rules decide.
    expect(warns({ model: null, from: 0 }, input([14, 16, 15]), rules)).toEqual({ warn: true, by: "rules" });
    expect(warns({ model: m, from: 0 }, input([]), rules)).toEqual({ warn: false, by: "rules" });
    const broken = input([0, 0, 0]);
    broken.history.forEach((h) => (h.amount = 0));
    expect(warns({ model: m, from: 0 }, broken, rules).by).toBe("rules");
    expect(warns({ model: m, from: 0.5 }, input([14, 16, 15]), rules)).toEqual({ warn: true, by: "model" });
  });
});

describe("the comparison", () => {
  it("learns, tunes and judges in that order, and no later outcome reaches the model", () => {
    const set = evaluationFacts();
    const { models } = compareMethods(set);
    // Turn every outcome of the judged period around: the models must not notice.
    const turned = set.map((b) => ({ ...b, facts: b.facts.map((f) => (f.day >= PERIODS.judgeFrom ? { ...f, late: !f.late } : f)) }));
    expect(compareMethods(turned).models).toEqual(models);
  });

  it("gives the counts in docs/model-decision.md: neither model is worth a trial, so the rules stay", () => {
    const c = compareMethods();
    expect([c.bills, c.late, c.newBuyers.bills, c.models.own.filter((m) => m.model).length]).toEqual([1330, 666, 30, 2]);
    expect(c.results).toEqual({
      guess: { warned: 627, wrong: 54, caught: 573, byModel: 0 }, rules: { warned: 706, wrong: 70, caught: 636, byModel: 0 },
      own: { warned: 694, wrong: 67, caught: 627, byModel: 130 }, shared: { warned: 738, wrong: 95, caught: 643, byModel: 1300 },
    });
    expect([passes(c, "own"), passes(c, "shared")]).toEqual([false, false]);
  });
});
