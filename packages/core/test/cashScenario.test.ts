import { describe, it, expect } from "vitest";
import { askBuyer, buildCashWindow, compareCash, decideCash, forecastCash, rankCalls, type Decision, type OpenBill, type Outgoing } from "../src";
const today = "2026-12-22";
const bill: OpenBill = {
  invoiceId: 1,
  buyerCode: "B1",
  buyerName: "Seller A",
  owed: 125.25,
  dueDate: today,
  expectedOn: "2026-12-24",
  band: "LOW",
  promised: false,
  disputed: false,
};
const costs: Outgoing[] = [
  { id: 1, name: "Rent", firstDue: "2026-12-25", repeats: "once", amount: 120, paidThrough: null },
];
it("detects a temporary shortfall even when both closing balances match", () => {
  const input = buildCashWindow(today, 50, 20, [bill], costs);
  const { expected, delayed, pushedOut } = compareCash(input, 7, { kind: "all" });
  expect(expected.first).toBeUndefined();
  expect(delayed.first).toMatchObject({ date: "2026-12-25", gap: 90, balance: -70 });
  expect(delayed.end).toBe(expected.end);
  expect(expected.end).toBe(55.25);
  expect(pushedOut).toBe(0);
  expect(input.receipts[0]?.date).toBe("2026-12-24");
  expect(compareCash(input, 0, { kind: "all" }).delayed).toEqual(expected);
});
it("counts today through day 30 inclusive and delays only the selected receipts", () => {
  const last = { ...bill, invoiceId: 2, buyerCode: "B2", owed: 45.5, band: "HIGH" as const, expectedOn: "2027-01-20" };
  const input = buildCashWindow(
    today,
    0,
    0,
    [
      { ...bill, expectedOn: today },
      last,
      { ...bill, invoiceId: 3, expectedOn: "2027-01-21" },
      { ...bill, invoiceId: 4, disputed: true },
      { ...bill, invoiceId: 5, expectedOn: null },
      { ...bill, invoiceId: 6, expectedOn: "2026-12-21" },
    ],
    [],
  );
  expect(input.receipts).toHaveLength(2);
  expect(input.until).toBe("2027-01-20");
  const result = compareCash(input, 1, { kind: "high" });
  expect(result.delayed.days).toHaveLength(30);
  expect(result.pushedOut).toBe(45.5);
  expect(result.delayed.days[0]?.incoming).toBe(125.25);
  expect(compareCash(input, 30, { kind: "buyer", code: "B1" }).pushedOut).toBe(125.25);
  expect(() => compareCash(input, 31, { kind: "all" })).toThrow();
});
it("matches M18 day by day for multiple installments on one invoice, recurring costs and high risk", () => {
  const bills = [
    { ...bill, installment: true, promised: true, owed: 500.01 },
    { ...bill, installment: true, promised: true, owed: 150.02, expectedOn: "2027-01-02" },
    { ...bill, invoiceId: 2, band: "HIGH" as const, owed: 100 },
  ];
  const outgoings = [{ ...costs[0]!, repeats: "weekly" as const }];
  const forecast = forecastCash({ today, startBalance: 10, keepAtLeast: 0, weeksAhead: 6, bills, outgoings });
  const scenario = compareCash(buildCashWindow(today, 10, 0, bills, outgoings), 30, { kind: "high" });
  expect(scenario.expected.days.map((d) => d.balance)).toEqual(forecast.days.slice(0, 30).map((d) => d.expected));
  expect(scenario.delayed.days.map((d) => d.balance)).toEqual(forecast.days.slice(0, 30).map((d) => d.careful));
  expect(forecast.weeks[0]?.comingIn).toBe(600.01);
  expect(forecast.weeks[1]?.comingIn).toBe(150.02);
});

// M80, on the example in docs/features.md. Monday 4 January 2027.
describe("who to ask", () => {
  const MON = "2027-01-04", THU = "2027-01-07", FRI = "2027-01-08", NEXT = "2027-01-11";
  const rs = (n: number) => Math.round(n * 100);
  const owed: OpenBill = { invoiceId: 118, invoiceNumber: "SF-118", buyerCode: "M", buyerName: "Mehta Garments", owed: 200000, dueDate: "2026-12-20", expectedOn: null, band: "HIGH", promised: false, disputed: false };
  const payroll: Outgoing = { id: 1, name: "Payroll", amount: 120000, firstDue: FRI, repeats: "once", paidThrough: null };
  const window = (bills: OpenBill[] = [owed], outgoings = [payroll]) => buildCashWindow(MON, 70000, 10000, bills, outgoings);
  const key = window().open[0]!.key;
  const pay = (first: number): Decision[] => [{ key, on: THU, paise: rs(first) }, { key, on: NEXT, paise: rs(200000 - first) }];

  it("previews partial receipts against payroll without changing the forecast", () => {
    const w = window(), baseline = decideCash(w, []);
    const preview = (n: number) => decideCash(w, askBuyer(w, "M", rs(n), THU));
    expect(preview(20000)).toMatchObject({ shortOn: FRI, lowest: rs(-30000), gap: rs(40000) });
    expect(preview(60000)).toMatchObject({ shortOn: null, lowest: rs(10000), gap: 0 });
    expect(decideCash(w, [])).toEqual(baseline);
    expect(() => decideCash(w, [...pay(60000), ...pay(60000)])).toThrow(RangeError);
  });

  it("rejects impossible dates before they inflate the receipt total", () => {
    for (const on of ["", "2027-01-32", "2027-02-29", "2027-01-07T11:00"]) {
      expect(() => decideCash(window(), [{ key, on, paise: 1 }])).toThrow(RangeError);
    }
    const w = window();
    expect(decideCash(w, [{ key, on: w.until, paise: 1 }]).received).toBe(1);
    expect(decideCash(w, [{ key, on: "2027-03-01", paise: 1 }])).toMatchObject({ beyond: 1, received: 0 });
  });

  it("reproduces every row of the shared example", () => {
    const w = window(), at = (d: Decision[]) => decideCash(w, d);
    expect(at([])).toMatchObject({ shortOn: FRI, gap: rs(60000), received: 0, outstanding: rs(200000), end: rs(-50000) });
    expect(at(pay(20000))).toMatchObject({ shortOn: FRI, gap: rs(40000), belowZero: rs(30000), received: rs(200000), outstanding: 0, end: rs(150000) });
    expect(at(pay(60000))).toMatchObject({ shortOn: null, gap: 0, received: rs(200000), end: rs(150000) }); // same total, better Friday
    expect(at([{ key, on: NEXT, paise: rs(200000) }])).toMatchObject({ gap: rs(60000), belowZero: rs(50000), end: rs(150000) });
  });

  it("changes nothing without a decision, and nothing in the window itself", () => {
    const other: OpenBill = { ...owed, invoiceId: 2, buyerCode: "S", owed: 15000.5, expectedOn: THU, dueDate: THU };
    const w = window([owed, other]), before = JSON.stringify(w);
    const same = decideCash(w, []), forecast = compareCash(w, 0, { kind: "all" }).expected;
    expect(same.days.map((d) => d.balance)).toEqual(forecast.days.map((d) => d.balance));
    expect(same.received).toBe(rs(forecast.total));
    decideCash(w, [{ key, on: THU, paise: rs(100) }]);
    expect(JSON.stringify(w)).toBe(before);
  });

  it("moves money instead of counting it twice, and leaves the rest of a part payment on its own day", () => {
    const dated = { ...owed, expectedOn: "2027-01-20" };
    const w = window([dated]), k = w.open[0]!.key;
    expect(decideCash(w, [{ key: k, on: THU, paise: rs(60000) }])).toMatchObject({ received: rs(200000), end: rs(150000), gap: 0 });
    expect(decideCash(w, [{ key: k, on: null, paise: rs(200000) }])).toMatchObject({ received: 0, outstanding: rs(200000) });
    expect(decideCash(w, [{ key: k, on: "2027-02-10", paise: rs(50000) }])).toMatchObject({ received: rs(150000), beyond: rs(50000), outstanding: rs(50000) });
    expect(() => decideCash(w, [{ key: k, on: THU, paise: rs(150000) }, { key: k, on: NEXT, paise: rs(50000.01) }])).toThrow();
    expect(() => decideCash(w, [{ key: "nothing", on: THU, paise: 1 }])).toThrow();
  });

  it("says what is left out: disputed bills and bills without a date that can be trusted", () => {
    const w = window([owed, { ...owed, invoiceId: 3, owed: 500, disputed: true }, { ...owed, invoiceId: 4, owed: 70.07, expectedOn: "2027-03-01" }]);
    expect(decideCash(w, [])).toMatchObject({ undated: rs(200500), beyond: rs(70.07), outstanding: rs(200570.07) });
    expect(decideCash(w, pay(20000)).undated).toBe(rs(500));
  });

  it("ranks the calls by what each one does to the first shortage", () => {
    const small = { ...owed, invoiceId: 5, buyerCode: "S", buyerName: "Small", owed: 30000 };
    const both = [{ ...owed, invoiceId: 6, buyerCode: "T", buyerName: "Two bills", owed: 40000 }, { ...owed, invoiceId: 7, buyerCode: "T", buyerName: "Two bills", owed: 20000, dueDate: "2026-12-01" }];
    const no = [{ ...owed, invoiceId: 8, buyerCode: "D", disputed: true }, { ...owed, invoiceId: 9, buyerCode: "P", promised: true, expectedOn: NEXT }, { ...owed, invoiceId: 10, buyerCode: "L", dueDate: NEXT }];
    const w = window([small, ...both, owed, ...no], [payroll, { ...payroll, id: 2, name: "Rent", amount: 210000, firstDue: "2027-01-15" }]);
    const calls = rankCalls(w);
    expect(calls.map((c) => [c.code, c.paise, c.bills, c.on])).toEqual([["M", rs(200000), 1, THU], ["T", rs(60000), 2, THU], ["S", rs(30000), 1, THU]]);
    // Mehta's money covers Friday and the rent; the two bills cover Friday only; the small one covers neither.
    expect(calls.map((c) => c.result.shortOn)).toEqual([null, "2027-01-15", FRI]);
    // A part of what a buyer owes goes to the oldest bill first.
    expect(askBuyer(w, "T", rs(25000), THU)).toEqual([{ key: expect.stringContaining("7"), on: THU, paise: rs(20000) }, { key: expect.stringContaining("6"), on: THU, paise: rs(5000) }]);
    expect(rankCalls(window([small], []))).toEqual([]);
  });

  it("asks for tomorrow at the earliest", () => {
    expect(rankCalls(window([owed], [{ ...payroll, firstDue: MON }]))[0]).toMatchObject({ on: "2027-01-05", result: { shortOn: MON } });
  });
});

it("only suggests the eligible bill in a mixed buyer balance", () => {
  const open = { ...bill, expectedOn: null };
  const bills = [open, { ...open, invoiceId: 2, callBlocked: true }, { ...open, invoiceId: 3, disputed: true },
    { ...open, invoiceId: 4, promised: true }];
  const w = buildCashWindow(today, 0, 0, bills, costs);
  expect(decideCash(w, []).outstanding).toBe(50100);
  expect(rankCalls(w)).toMatchObject([{ bills: 1, paise: 12525 }]);
  expect(askBuyer(w, "B1", 50100, today)).toEqual([{ key: "1@", paise: 12525, on: today }]);
  expect(forecastCash({ today, startBalance: 0, keepAtLeast: 0, weeksAhead: 1, bills, outgoings: costs }).call!.total).toBe(125.25);
});
