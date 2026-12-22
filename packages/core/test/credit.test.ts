import { expect, it } from "vitest";
import { creditProfile, orderPreview, parseCreditAmount, type CreditFacts } from "../src";
const history = (days: number[]) =>
  days.map((lateness, i) => ({ bill: "B" + i, amount: 10000000, paid: "2026-12-12", lateness }));
const good: CreditFacts = {
  outstanding: 2000000,
  overdue: 0,
  disputed: 0,
  oldestDays: 0,
  brokenDates: 0,
  ownerLimit: null,
  history: history([0, 0, 0]),
};
it("does not invent a score or limit for a new buyer", () => {
  const p = creditProfile({ ...good, history: history([0, 0]) });
  expect(p).toMatchObject({ score: null, suggested: null, available: null });
  expect(orderPreview(p, 50000000)).toEqual({ gross: 52000000, advance: null, exposure: null });
});
it("subtracts outstanding just once and floors available credit at zero", () => {
  const p = creditProfile({ ...good, disputed: 2000000, overdue: 2000000 });
  expect(p).toMatchObject({ score: 100, suggested: 10000000, available: 8000000 });
  expect(orderPreview(p, 50000000)).toEqual({ gross: 52000000, advance: 42000000, exposure: 10000000 });
  expect(orderPreview(p, 5000).advance).toBe(0);
  const noRoom = creditProfile({ ...good, ownerLimit: 0 });
  expect(orderPreview(noRoom, 5000)).toEqual({ gross: 2005000, advance: 5000, exposure: 2000000 });
  expect(() => orderPreview(p, -1)).toThrow();
});
it("uses a median, explains deductions and flags worsening payment behaviour", () => {
  const records = history([15, 20, 10, 0, 0, 0]);
  records[0]!.amount = 999999999;
  const p = creditProfile({ ...good, history: records, oldestDays: 3, brokenDates: 1 });
  expect(p).toMatchObject({ score: 62, median: 10000000, suggested: 5000000 });
  expect(p.warnings.join(" ")).toContain("Average delay rose");
  expect(p.factors.reduce((n, r) => n - r.points, 100)).toBe(p.score);
});
it("caps deductions and flags repeated broken promises even with a strong history", () => {
  expect(creditProfile({ ...good, brokenDates: 2 })).toMatchObject({ score: 80, suggested: 0 });
  expect(creditProfile({ ...good, oldestDays: 30 })).toMatchObject({ score: 70, suggested: 0 });
  expect(creditProfile({ ...good, history: history([50, 50, 50]), oldestDays: 200, brokenDates: 100 }).score).toBe(0);
});
it("supports Indian grouping and paise without silently accepting invalid amounts", () => {
  expect(parseCreditAmount("₹ 5,00,000.07")).toBe(50000007);
  expect(parseCreditAmount("0")).toBe(0);
  for (const s of ["", "-1", "1.001", "25,00", "1e5", "Infinity", "1.0.0"]) expect(parseCreditAmount(s)).toBeNull();
});
