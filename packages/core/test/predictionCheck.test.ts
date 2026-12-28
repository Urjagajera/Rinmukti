import { describe, expect, it } from "vitest";
import {
  addDays, DEFAULT_LATE_PAY_CONFIG, replayFacts, replayPredictions, scoreLatePayment, summarisePredictions, type MissedPromise, type PastBill, type PastReminder,
} from "../src/index";

const settings = { latePay: DEFAULT_LATE_PAY_CONFIG, ignoredReminder: { lookbackDays: 60, responseDays: 3 } };
const TODAY = "2026-12-25";
let next = 1;
const bill = (buyerId: number, dueDate: string, paidOn: string | null, change: Partial<PastBill> = {}): PastBill => ({
  id: next++, number: `N${next}`, buyerId, buyerName: `Buyer ${buyerId}`, invoiceDate: "2026-06-01", dueDate, amount: 1000,
  status: paidOn ? "paid" : "open", paidOn, disputedInPast: false, payments: paidOn ? [{ on: paidOn, amount: 1000 }] : [], ...change,
});
const run = (bills: PastBill[], reminders: PastReminder[] = [], missed: MissedPromise[] = [], today = TODAY) =>
  replayPredictions(bills, reminders, missed, settings, today);
const of = (r: ReturnType<typeof run>, b: PastBill) => r.checked.find((c) => c.id === b.id);

describe("replaying past predictions", () => {
  it("uses nothing learned on or after the check day", () => {
    const early = bill(1, "2026-08-01", "2026-08-02");
    const target = bill(1, "2026-10-20", "2026-11-19"); // checked on 13 October
    const before = of(run([early, target]), target)!;
    expect(before.checkedOn).toBe("2026-10-13");

    // All of this happened from 13 October on, so the prediction must stay exactly the same.
    const later = [bill(1, "2026-09-01", "2026-10-13"), bill(1, "2026-10-14", "2026-12-01"), bill(1, "2026-11-01", "2026-12-20")];
    const reminders: PastReminder[] = [{ buyerId: 1, sentOn: "2026-10-12", openedOn: null, billIds: [target.id] }, { buyerId: 1, sentOn: "2026-10-20", openedOn: null, billIds: [target.id] }];
    const missed: MissedPromise[] = [{ buyerId: 1, promisedOn: "2026-10-30" }, { buyerId: 1, promisedOn: "2026-10-12" }];
    // The bill settled on the 13th was still open that morning, so it may only show up as another overdue bill.
    const withLater = of(run([early, target, later[1]!, later[2]!], reminders, missed), target)!;
    expect(withLater).toEqual(before);
    const withOpen = of(run([early, target, later[0]!]), target)!;
    expect([withOpen.expectedDaysLate, withOpen.lastTimeDaysLate]).toEqual([before.expectedDaysLate, before.lastTimeDaysLate]);
    expect(withOpen.score).toBeGreaterThan(before.score);
    // The outcome of the bill itself is not an input either.
    const paidOnTime = { ...target, paidOn: "2026-10-20", payments: [{ on: "2026-10-20", amount: 1000 }] };
    expect(of(run([early, paidOnTime]), paidOnTime)!.score).toBe(before.score);
  });

  it("does use what was known by then", () => {
    const target = bill(2, "2026-10-20", null);
    const clean = of(run([bill(2, "2026-08-01", "2026-08-01"), target]), target)!;
    const reminders: PastReminder[] = [{ buyerId: 2, sentOn: "2026-10-01", openedOn: null, billIds: [target.id] }];
    expect(of(run([bill(2, "2026-08-01", "2026-08-01"), target], reminders, [{ buyerId: 2, promisedOn: "2026-10-05" }]), target)!.score).toBe(clean.score + 8);
    // Another buyer's trouble says nothing about this one.
    expect(of(run([bill(2, "2026-08-01", "2026-08-01"), target], [{ ...reminders[0]!, buyerId: 9 }], [{ buyerId: 9, promisedOn: "2026-10-05" }]), target)!.score).toBe(clean.score);
  });

  it("checks only bills whose outcome is certain, with the score's own grace days", () => {
    const onGrace = bill(3, "2026-12-01", "2026-12-04");
    const afterGrace = bill(3, "2026-12-01", "2026-12-05");
    const unpaid = bill(3, "2026-12-01", null);
    const undecided = bill(3, "2026-12-22", null); // grace ends today
    const early = bill(3, "2026-12-10", "2026-11-20");
    const disputed = bill(3, "2026-12-01", null, { status: "disputed" });
    const writtenOff = bill(3, "2026-12-01", null, { status: "written_off" });
    const shortTerms = bill(3, "2026-12-05", "2026-12-05", { invoiceDate: "2026-12-03" });
    const r = run([onGrace, afterGrace, unpaid, undecided, early, disputed, writtenOff, shortTerms]);
    expect(of(r, onGrace)).toMatchObject({ late: false, actualDaysLate: 3 });
    expect(of(r, afterGrace)).toMatchObject({ late: true, actualDaysLate: 4 });
    expect(of(r, unpaid)).toMatchObject({ late: true, actualDaysLate: null });
    expect(of(r, undecided)).toBeUndefined();
    expect(of(r, shortTerms)!.checkedOn).toBe("2026-12-04");
    expect(r.left).toEqual({ paidBeforeCheck: 1, disputedOrWrittenOff: 2 });
  });

  it("M68: holds only the recent bills the score uses, and gives the same answer in any order", () => {
    // One buyer with 400 bills, several due on the same day and paid on the same day.
    const years = Array.from({ length: 400 }, (_, i) => {
      const due = addDays("2024-01-01", (i >> 1) * 5);
      return bill(6, due, i % 9 ? addDays(due, (i * 7) % 23) : null, { invoiceDate: addDays(due, -30), amount: 1000 + i });
    });
    const { facts } = replayFacts(years, [], [], settings, TODAY);
    expect(facts.length).toBeGreaterThan(350);
    expect(Math.max(...facts.map((f) => f.input.history.length))).toBe(DEFAULT_LATE_PAY_CONFIG.historyWindow);
    // The latest twelve settled by that morning, oldest first; on the same due date, the later entry counts as later.
    const last = facts.at(-1)!;
    expect(last.input.history.map((h) => h.amount)).toEqual(years
      .filter((b) => b.paidOn && b.paidOn < last.day).sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id - b.id).slice(-12).map((b) => b.amount));
    const byId = (r: ReturnType<typeof run>) => [...r.checked].sort((a, b) => a.id - b.id);
    expect(byId(run([...years].reverse()))).toEqual(byId(run(years)));
  });

  it("adds up on a case worked by hand", () => {
    const bills = [
      bill(4, "2026-08-01", "2026-08-11"), // first bill: nothing known, late
      bill(4, "2026-09-01", "2026-09-11"), // last time 10 days, expected 10: warned, late
      bill(4, "2026-10-01", "2026-10-02"), // still expected 10: warned, but paid on time
      bill(5, "2026-08-01", "2026-08-01"), // first bill: nothing known, on time
      bill(5, "2026-09-01", null), // last time 0 days: no warning, and still unpaid
    ];
    expect(summarisePredictions(run(bills).checked, 3)).toEqual({
      bills: 5, late: 3, newBuyers: { bills: 2, late: 1 }, datesCompared: 2,
      likelyLate: { flagged: 0, falseAlarms: 0, caught: 0, medianErrorDays: 4.5 }, // errors 0 and 9
      watchOrWorse: { flagged: 2, falseAlarms: 1, caught: 1, medianErrorDays: 4.5 },
      lastTime: { flagged: 2, falseAlarms: 1, caught: 1, medianErrorDays: 4.5 },
    });
  });
});

it("never calls a bill on track while expecting it late", () => {
  const paid = (daysLate: number) => ({ amount: 1000, dueDate: "2026-09-01", paidDate: `2026-09-${String(1 + daysLate).padStart(2, "0")}`, disputed: false, paidInParts: false });
  const score = (daysLate: number) => scoreLatePayment({
    invoiceAmount: 1000, dueDate: "2026-12-01", asOf: "2026-11-24", history: Array.from({ length: 5 }, () => paid(daysLate)), otherOverdueCount: 0, ignoredReminders: 0, brokenPromises: 0,
  });
  expect(score(3)).toMatchObject({ band: "LOW", expectedDaysLate: 3 });
  expect(score(4)).toMatchObject({ band: "MEDIUM", expectedDaysLate: 4 });
  expect(score(4).reasons.at(-1)!.text).toBe("Expected about 4 days after the due date, going by recent bills");
});
