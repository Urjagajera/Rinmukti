import { describe, expect, it } from "vitest";
import {
  dso,
  msmedInterest,
  planReminders,
  scoreLatePayment,
  statutoryTerms,
  type LatePayInput,
  type PaidInvoice,
} from "../src";

const paid = (dueDate: string, daysLate: number, amount = 50_000, extra: Partial<PaidInvoice> = {}): PaidInvoice => ({
  amount,
  dueDate,
  paidDate: new Date(Date.parse(`${dueDate}T00:00:00Z`) + daysLate * 86_400_000).toISOString().slice(0, 10),
  disputed: false,
  paidInParts: false,
  ...extra,
});

const months = ["2026-05-10", "2026-06-10", "2026-07-10", "2026-08-10", "2026-09-10", "2026-10-10"];

const base: LatePayInput = {
  invoiceAmount: 50_000,
  dueDate: "2026-12-31",
  asOf: "2026-12-17",
  history: months.map((d) => paid(d, 0)),
  otherOverdueCount: 0,
  ignoredReminders: 0,
  brokenPromises: 0,
};

describe("scoreLatePayment", () => {
  it("rates a buyer who always pays on time as low risk, expected on the due date", () => {
    const r = scoreLatePayment(base);
    expect(r.band).toBe("LOW");
    expect(r.score).toBe(0);
    expect(r.expectedPayDate).toBe("2026-12-31");
  });

  it("rates a slow, worsening, already-overdue buyer as high risk and explains every point", () => {
    const r = scoreLatePayment({
      ...base,
      history: [0, 5, 10, 25, 35, 45].map((late, i) => paid(months[i]!, late)),
      otherOverdueCount: 2,
      ignoredReminders: 1,
    });
    expect(r.band).toBe("HIGH");
    expect(r.reasons.map((x) => x.factor)).toEqual(
      expect.arrayContaining(["avg_days_late", "late_share", "worsening_trend", "other_overdue", "unresponsive"]),
    );
    const sum = Math.round(r.reasons.reduce((s, x) => s + x.points, 0) * 10) / 10;
    expect(r.score).toBe(Math.min(100, sum));
    expect(r.expectedDaysLate).toBeGreaterThan(25); // recent invoices weigh more
  });

  it("flags a new buyer as uncertain and gives no expected date", () => {
    const r = scoreLatePayment({ ...base, history: [] });
    expect(r.reasons).toEqual([expect.objectContaining({ factor: "thin_history", text: "New buyer: no payment history yet" })]);
    expect(r.expectedPayDate).toBeNull();
  });

  it("flags an invoice far larger than the buyer's usual", () => {
    const r = scoreLatePayment({ ...base, invoiceAmount: 150_000 });
    expect(r.reasons[0]).toMatchObject({ factor: "unusual_size", points: 10 });
  });

  it("scores an invoice that is already overdue higher, and never expects it before today", () => {
    const slow = { ...base, history: months.map((d) => paid(d, 5)) };
    const notDue = scoreLatePayment(slow);
    const overdue = scoreLatePayment({ ...slow, dueDate: "2026-11-17" }); // 30 days past due
    expect(overdue.reasons.find((x) => x.factor === "already_overdue")).toMatchObject({ factor: "already_overdue", points: 15, text: "30 days past due already" });
    expect(overdue.score).toBeGreaterThan(notDue.score);
    expect(overdue.expectedPayDate).toBe("2026-12-17");
  });

  it("never shows a late invoice as on track, whatever the buyer's record", () => {
    const onTime = scoreLatePayment({ ...base, dueDate: "2026-12-15" }); // 2 days late: within grace
    expect(onTime.band).toBe("LOW");
    const tenLate = scoreLatePayment({ ...base, dueDate: "2026-12-07" });
    expect(tenLate.band).toBe("MEDIUM");
    expect(tenLate.reasons[0]).toMatchObject({ factor: "overdue_floor", points: 0 });
    const sum = Math.round(tenLate.reasons.reduce((s, x) => s + x.points, 0) * 10) / 10;
    expect(tenLate.score).toBe(sum); // the score itself is unchanged
    expect(scoreLatePayment({ ...base, dueDate: "2026-11-10" }).band).toBe("HIGH"); // 37 days late
  });

  it("never expects payment before the due date", () => {
    const r = scoreLatePayment({ ...base, history: months.map((d) => paid(d, -5)) });
    expect(r.expectedDaysLate).toBe(0);
  });
});

describe("statutoryTerms", () => {
  const s = { acceptanceDate: "2026-11-01", supplierSize: "MICRO" as const, supplierUdyamRegistered: true, supplierIsTrader: false };

  it("caps agreed terms at 45 days from acceptance", () => {
    const r = statutoryTerms({ ...s, agreedDueDate: "2027-01-30" });
    expect(r).toMatchObject({ msmedApplies: true, statutoryDueDate: "2026-12-16", agreementCapped: true, section43BhApplies: true });
  });

  it("uses 15 days when there is no written agreement", () => {
    expect(statutoryTerms({ ...s, agreedDueDate: null }).statutoryDueDate).toBe("2026-11-16");
  });

  it("keeps a shorter agreed date", () => {
    expect(statutoryTerms({ ...s, agreedDueDate: "2026-11-30" })).toMatchObject({ statutoryDueDate: "2026-11-30", agreementCapped: false });
  });

  it("does not apply to medium or unregistered suppliers, and 43B(h) skips traders", () => {
    expect(statutoryTerms({ ...s, supplierSize: "MEDIUM", agreedDueDate: null }).msmedApplies).toBe(false);
    expect(statutoryTerms({ ...s, supplierUdyamRegistered: false, agreedDueDate: null }).msmedApplies).toBe(false);
    expect(statutoryTerms({ ...s, supplierIsTrader: true, agreedDueDate: null })).toMatchObject({ msmedApplies: true, section43BhApplies: false });
  });
});

describe("msmedInterest", () => {
  it("is zero until the statutory due date passes", () => {
    expect(msmedInterest(100_000, "2026-12-16", "2026-12-16", 6)).toBe(0);
  });

  it("compounds monthly at 3x the bank rate", () => {
    // 3 x 6% = 18% a year = 1.5% a month; 60 days = 2 completed months
    expect(msmedInterest(100_000, "2026-10-01", "2026-11-30", 6)).toBe(3022.5);
  });
});

describe("planReminders", () => {
  it("starts earlier for high-risk buyers and adds the statutory notice", () => {
    const high = planReminders("2026-12-31", "HIGH", "2026-12-31");
    const low = planReminders("2026-12-31", "LOW", null);
    expect(high[0]!.date).toBe("2026-12-24");
    expect(low[0]!.date).toBe("2026-12-28");
    expect(high.some((x) => x.tone === "STATUTORY" && x.date === "2027-01-01")).toBe(true);
    expect(low.some((x) => x.tone === "STATUTORY")).toBe(false);
    expect(high.map((x) => x.date)).toEqual([...high.map((x) => x.date)].sort());
  });
});

describe("dso", () => {
  it("computes days sales outstanding", () => {
    expect(dso(300_000, 900_000, 90)).toBe(30);
    expect(dso(1, 0, 90)).toBe(0);
  });
});
