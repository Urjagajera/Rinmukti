import { describe, expect, it } from "vitest";
import { compareCycle, estimateLines, EXAMPLE, measuredLines } from "../../../apps/dashboard/lib/impact";
import { translator } from "../../../apps/dashboard/lib/i18n";
import type { CashCycle } from "../../../apps/dashboard/lib/ownerTypes";
import { paidSooner } from "../src";

const t = translator("en");
const side = (invoicesPaid: number, avgDaysToPay: number | null) => ({ invoicesPaid, avgDaysToPay, avgDaysLate: 5, paidOnTimeShare: 0.5 });
const cycle = (c: Partial<CashCycle> = {}): CashCycle => ({
  dsoByMonth: [], remindersStartedOn: "2026-11-01", daysSinceStart: 30, minDays: 30, before: side(10, 55.2), since: side(10, 45), stillLate: 4,
  viaReminderLink: { payments: 0, amount: 0 }, minComparable: 10, dsoPeriodDays: 90, periodSales: 0, beforeWindowDays: 180, graceDays: 0, ...c });
const measured = (c?: Partial<CashCycle>, demo = false) => measuredLines(cycle(c), demo, t, (d) => d).join("\n");

describe("M110: impact to share", () => {
  it("compares only with enough paid bills on both sides and enough days", () => {
    expect(compareCycle(cycle()).sooner).toBe(10.2);
    expect(compareCycle(cycle({ since: side(10, 60) })).sooner).toBe(-4.8); // slower is reported too
    for (const short of [{ before: side(9, 55) }, { since: side(9, 45) }, { since: side(0, null) }, { daysSinceStart: 29 }]) {
      expect(compareCycle(cycle(short)).sooner).toBeNull();
      expect(measured(short)).toContain("Too early to say");
      expect(measured(short)).not.toContain("Average days");
    }
    expect(measured({ remindersStartedOn: null })).toContain("No real reminder");
  });

  it("carries the periods, sample sizes and what was left out, and never calls it DSO", () => {
    const text = measured();
    for (const part of ["180 days before 2026-11-01", "(30 days)", "10 before, 10 since", "55.2 before, 45.0 since", "4 are late now", "does not prove"]) expect(text).toContain(part);
    expect(text).not.toMatch(/DSO|made up/);
    expect(measured({}, true)).toContain("made up");
  });

  it("labels the example and keeps the estimate apart from profit", () => {
    const r = paidSooner({ sales: 3_65_00_000_00, days: 55, sooner: 10, rate: 14, cost: null });
    if ("wrong" in r) throw new Error(r.wrong);
    const text = estimateLines(EXAMPLE, r, true, t).join("\n");
    for (const part of ["NOT A RESULT", "not a real business", "in 45 days instead of 55", "₹10,00,000", "₹1,40,000", "not profit", "before the cost"]) expect(text).toContain(part);
    expect(estimateLines({ ...EXAMPLE, rate: "" }, { ...r, interest: null }, false, t).join("\n")).not.toMatch(/interest|real business/);
  });
});
