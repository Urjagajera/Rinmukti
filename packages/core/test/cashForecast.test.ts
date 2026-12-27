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

describe("what the first short day is made of", () => {
  const sum = (rows: Array<{ amount: number }>) => Math.round(rows.reduce((n, r) => n + r.amount, 0) * 100) / 100;
  const adds = (f: ReturnType<typeof run>, which: "expected" | "careful") => {
    const s = f.shortfall!;
    const balance = f.days.find((d) => d.date === s.by)![which];
    expect(Math.round((f.startBalance + sum(s.coming) - sum(s.going)) * 100) / 100).toBe(balance);
    expect(s.missing).toBe(Math.round((f.keepAtLeast - balance) * 100) / 100);
    return s;
  };

  it("adds up to the paisa: bank and buyers in, payments out, the rest is missing", () => {
    const f = run([
      bill({ buyerCode: "A", buyerName: "Asha", owed: 40.1, expectedOn: "2026-12-22" }),
      bill({ buyerCode: "A", buyerName: "Asha", owed: 10.05, expectedOn: "2026-12-24", installment: true }),
      bill({ buyerCode: "HOT", band: "HIGH", owed: 20, expectedOn: "2026-12-23" }),
      bill({ buyerCode: "LATER", owed: 900, expectedOn: "2026-12-30" }),
    ], [pay({ name: "Rent", amount: 30.4, firstDue: "2026-12-22", repeats: "weekly" }), pay({ amount: 300, firstDue: "2026-12-29" })], { keepAtLeast: 5 });
    const s = adds(f, "expected");
    expect(s.by).toBe("2026-12-29");
    expect(s.coming).toEqual([{ buyerCode: "A", buyerName: "Asha", amount: 50.15, on: "2026-12-24" }, expect.objectContaining({ buyerCode: "HOT", amount: 20 })]);
    expect(s.going).toEqual([{ name: "Rent", amount: 30.4, on: "2026-12-22" }, { name: "Rent", amount: 30.4, on: "2026-12-29" }, { name: "Wages", amount: 300, on: "2026-12-29" }]);
  });

  it("leaves likely-late buyers out when they are the risk, and offers them as the ones to ask", () => {
    const f = run([bill({ buyerCode: "RISK", band: "HIGH", owed: 80, expectedOn: "2026-12-24" }), bill({ buyerCode: "SAFE", owed: 10, expectedOn: "2026-12-24" })], [pay({})]);
    expect(f.level).toBe("at_risk");
    const s = adds(f, "careful");
    expect(s.coming.map((c) => c.buyerCode)).toEqual(["SAFE"]);
    expect(s.canHelp).toEqual([{ buyerCode: "RISK", buyerName: expect.any(String), amount: 80, bills: 1, oldestDue: "2026-12-20" }]);
  });

  it("offers every buyer who can fairly be asked, largest first, and none that cannot", () => {
    const f = run([
      bill({ buyerCode: "SMALL", owed: 30, expectedOn: TODAY, dueDate: "2026-12-01" }),
      bill({ buyerCode: "BIG", owed: 60, expectedOn: TODAY, dueDate: "2026-11-20" }),
      bill({ buyerCode: "BIG", owed: 25, expectedOn: TODAY, dueDate: "2026-12-02" }),
      bill({ buyerCode: "DISPUTED", disputed: true }), bill({ buyerCode: "PROMISED", promised: true, expectedOn: "2026-12-29" }),
      bill({ buyerCode: "NOTDUE", dueDate: "2027-01-20", expectedOn: "2027-01-25" }), bill({ buyerCode: "COUNTED", expectedOn: "2026-12-23", owed: 5 }),
    ], [pay({})]);
    const s = adds(f, "expected");
    expect(s.canHelp.map((h) => [h.buyerCode, h.amount, h.bills, h.oldestDue])).toEqual([["BIG", 85, 2, "2026-11-20"], ["SMALL", 30, 1, "2026-12-01"]]);
    // Whom to call first is always the start of this list.
    expect(f.call!.buyers.map((b) => b.buyerCode)).toEqual(s.canHelp.slice(0, f.call!.buyers.length).map((h) => h.buyerCode));
  });

  it("handles a shortage today with nothing coming in, and says nothing when there is enough", () => {
    const s = adds(run([], [pay({ firstDue: TODAY })]), "expected");
    expect(s).toEqual({ by: TODAY, missing: 50, coming: [], going: [{ name: "Wages", amount: 100, on: TODAY }], canHelp: [] });
    expect(run([bill({ owed: 200, expectedOn: "2026-12-22" })], [pay({})]).shortfall).toBeNull();
  });
});
