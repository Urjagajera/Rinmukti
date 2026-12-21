import { describe, expect, it } from "vitest";
import { forecastCash, outgoingDates, type OpenBill, type Outgoing } from "../src";

const TODAY = "2026-12-21";
let id = 0;
const bill = (o: Partial<OpenBill>): OpenBill => ({
  invoiceId: ++id, buyerCode: `B${id}`, buyerName: `Buyer ${id}`, owed: 100, dueDate: "2026-12-20", expectedOn: "2026-12-30",
  band: "LOW", promised: false, disputed: false, ...o,
});
const pay = (o: Partial<Outgoing>): Outgoing => ({ id: 1, name: "Wages", amount: 100, firstDue: "2026-12-26", repeats: "once", paidThrough: null, ...o });
const run = (bills: OpenBill[], outgoings: Outgoing[], more = {}) =>
  forecastCash({ today: TODAY, startBalance: 50, keepAtLeast: 0, weeksAhead: 4, bills, outgoings, ...more });

describe("payments to make", () => {
  it("repeats weekly and monthly, keeping month ends, and skips what is paid", () => {
    expect(outgoingDates(pay({ repeats: "weekly" }), TODAY, "2027-01-10")).toEqual(["2026-12-26", "2027-01-02", "2027-01-09"]);
    expect(outgoingDates(pay({ repeats: "monthly", firstDue: "2027-01-31" }), TODAY, "2027-04-30")).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
    expect(outgoingDates(pay({ repeats: "weekly", paidThrough: "2026-12-26" }), TODAY, "2027-01-03")).toEqual(["2027-01-02"]);
    expect(outgoingDates(pay({ firstDue: "2026-01-01" }), TODAY, "2027-01-10")).toEqual([]);
  });
});

describe("cash forecast", () => {
  it("finds the first short day and the gap when a buyer pays after the wages are due", () => {
    const f = run([bill({ owed: 200, expectedOn: "2026-12-30" })], [pay({ amount: 120 })]);
    expect(f.level).toBe("short");
    expect(f.expected).toEqual({ shortOn: "2026-12-26", lowest: -70, lowestOn: "2026-12-26", gap: 70 });
    expect(f.days.at(-1)).toMatchObject({ expected: 130 });
    expect(f.call).toMatchObject({ by: "2026-12-26", total: 200, enough: true });
  });

  it("does not count late money that has no believable date", () => {
    const late = bill({ owed: 500, dueDate: "2026-11-01", expectedOn: TODAY });
    const f = run([late], [pay({})]);
    expect(f.level).toBe("short");
    expect(f.notCounted).toEqual({ bills: 1, amount: 500 });
    // Promised for today, or due today from someone who pays on time: counted.
    expect(run([{ ...late, promised: true }], [pay({})]).level).toBe("ok");
    expect(run([{ ...late, dueDate: TODAY }], [pay({})]).level).toBe("ok");
    expect(run([bill({ expectedOn: null }), bill({ disputed: true })], []).notCounted.bills).toBe(2);
  });

  it("warns separately when only the likely-late buyers stand between the owner and a shortage", () => {
    const f = run([bill({ owed: 80, band: "HIGH", expectedOn: "2026-12-24", buyerCode: "RISK" })], [pay({})]);
    expect(f.level).toBe("at_risk");
    expect(f.expected.shortOn).toBeNull();
    expect(f.careful).toMatchObject({ shortOn: "2026-12-26", gap: 50 });
    expect(f.call!.buyers.map((b) => b.buyerCode)).toEqual(["RISK"]);
  });

  it("lists only bills that are due and not promised, and says when they are not enough", () => {
    const f = run([
      bill({ buyerCode: "NOTDUE", dueDate: "2027-01-20", expectedOn: "2027-01-25", owed: 900 }),
      bill({ buyerCode: "PROMISED", promised: true, expectedOn: "2026-12-29", owed: 900 }),
      bill({ buyerCode: "OLD", dueDate: "2026-11-01", expectedOn: TODAY, owed: 30 }),
    ], [pay({ amount: 100 })]);
    expect(f.call).toMatchObject({ buyers: [{ buyerCode: "OLD", amount: 30, bills: 1 }], enough: false });
  });

  it("money collected early is not counted again later", () => {
    // 100 expected on 30 Dec already pays the 5 Jan bill; pulling it forward cannot pay both.
    const f = run([bill({ owed: 100, buyerCode: "A" }), bill({ owed: 90, buyerCode: "B", expectedOn: TODAY, dueDate: "2026-12-01" })],
      [pay({ amount: 100 }), pay({ amount: 100, firstDue: "2027-01-05" })]);
    expect(f.call).toMatchObject({ enough: true, buyers: [{ buyerCode: "A" }, { buyerCode: "B" }] });
  });

  it("respects the amount the owner wants to keep, and the weeks add up", () => {
    expect(run([], [], { keepAtLeast: 60 }).expected).toMatchObject({ shortOn: TODAY, gap: 10 });
    const f = run([bill({ owed: 200 })], [pay({ repeats: "weekly", amount: 10 })]);
    expect(f.weeks).toHaveLength(4);
    expect(f.weeks.reduce((s, w) => s + w.comingIn - w.goingOut, 50)).toBe(f.weeks.at(-1)!.endExpected);
    expect(f.level).toBe("ok");
    expect(f.call).toBeNull();
  });
});
