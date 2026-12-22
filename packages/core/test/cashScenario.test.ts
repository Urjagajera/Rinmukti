import { it, expect } from "vitest";
import { buildCashWindow, compareCash, forecastCash, type OpenBill, type Outgoing } from "../src";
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
