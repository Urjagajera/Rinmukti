import { describe, expect, it } from "vitest";
import { addDays, previewPlan, renderPlanRequest, type OpenBill, type Outgoing, type Split } from "../src";

// The shared example of docs/15-collections-roadmap.md. Monday 4 January 2027, in paise.
const today = "2027-01-04", THU = "2027-01-07", FRI = "2027-01-08", MON = "2027-01-11";
const rs = (n: number) => Math.round(n * 100);
const bill: OpenBill = { invoiceId: 1, invoiceNumber: "SF-118", buyerCode: "M", buyerName: "Mehta Garments", owed: 200000, dueDate: "2026-12-20", expectedOn: null, band: "HIGH", promised: false, disputed: false };
const payroll: Outgoing = { id: 1, name: "Payroll", amount: 120000, firstDue: FRI, repeats: "once", paidThrough: null };
const split = (first: number, total = 200000, a = THU, b = MON): Split => [{ date: a, paise: rs(first) }, { date: b, paise: rs(total) - rs(first) }];
const base = { today, startBalance: 70000, keepAtLeast: 10000, outgoings: [payroll], bills: [bill], invoiceId: 1, asked: split(20000) };

describe("the shared example", () => {
  const p = previewPlan(base);
  it("finds payroll ₹30,000 short and the reserve ₹40,000 short", () => {
    expect(p.offer).toEqual({ shortOn: FRI, paying: ["Payroll"], lowest: rs(-30000), lowestOn: FRI, gap: rs(40000), belowZero: rs(30000), end: rs(150000) });
  });
  it("asks for ₹60,000 first, ₹40,000 more than offered", () => {
    expect(p).toMatchObject({ verdict: "ask", need: rs(60000), revised: { suggested: true, split: split(60000), result: { gap: 0, lowest: rs(10000), end: rs(150000) } } });
  });
  it("shows what happens when Thursday's money comes on Monday", () => {
    expect(p.late).toMatchObject({ lowest: rs(-50000), lowestOn: FRI, gap: rs(60000), belowZero: rs(50000) });
  });
  it("needs ₹50,000 first without a reserve", () => {
    expect(previewPlan({ ...base, keepAtLeast: 0 }).need).toBe(rs(50000));
  });
});

it("asks for an earlier date when the shortage comes before the first payment", () => {
  const p = previewPlan({ ...base, outgoings: [{ ...payroll, firstDue: "2027-01-06" }] });
  expect(p).toMatchObject({ verdict: "ask", offer: { shortOn: "2027-01-06" }, revised: { split: split(60000, 200000, "2027-01-05"), result: { gap: 0 } } });
});

it("does not ask for more when the offer is enough", () => {
  const p = previewPlan({ ...base, asked: split(60000) });
  expect(p).toMatchObject({ verdict: "enough", revised: null, offer: { gap: 0, shortOn: null } });
});

it("compares the owner's own split, and says when a larger first payment would do", () => {
  expect(previewPlan({ ...base, own: split(59999.99) })).toMatchObject({ verdict: "more", need: rs(60000), revised: { suggested: false, result: { gap: 1 } } });
  expect(previewPlan({ ...base, own: split(60000) }).verdict).toBe("ask");
});

it("keeps every paisa, and is exact to one", () => {
  const p = previewPlan({ ...base, startBalance: 70000.37, bills: [{ ...bill, owed: 200000.01 }], asked: split(20000, 200000.01) });
  expect(p.need).toBe(rs(59999.63));
  expect(p.revised!.split[0].paise + p.revised!.split[1].paise).toBe(rs(200000.01));
  expect(p.revised!.result.gap).toBe(0);
});

describe("says when no split can help", () => {
  it("a payment due today, before any money could come", () => {
    expect(previewPlan({ ...base, outgoings: [{ ...payroll, firstDue: today }] })).toMatchObject({ verdict: "before", revised: null, offer: { shortOn: today, paying: ["Payroll"] } });
    // The owner's own dates are judged as they are.
    expect(previewPlan({ ...base, outgoings: [{ ...payroll, firstDue: "2027-01-06" }], own: split(60000) })).toMatchObject({ verdict: "before" });
  });
  it("a bill smaller than what is missing", () => {
    expect(previewPlan({ ...base, bills: [{ ...bill, owed: 50000 }], asked: split(20000, 50000) })).toMatchObject({ verdict: "too_small", revised: null });
  });
  it("a larger payment after all of it has arrived", () => {
    const p = previewPlan({ ...base, asked: split(60000), outgoings: [payroll, { id: 2, name: "GST", amount: 500000, firstDue: "2027-01-20", repeats: "once", paidThrough: null }] });
    expect(p).toMatchObject({ verdict: "after", revised: null, offer: { shortOn: "2027-01-20", paying: ["GST"] } });
  });
});

it("replaces only this bill, and counts other buyers and repeating payments unchanged", () => {
  const other: OpenBill = { ...bill, invoiceId: 2, buyerCode: "S", owed: 15000, dueDate: "2027-01-06", expectedOn: "2027-01-06" };
  const p = previewPlan({ ...base, bills: [{ ...bill, expectedOn: "2027-01-05" }, other], outgoings: [{ ...payroll, repeats: "weekly" }] });
  expect(p.unchanged).toMatchObject({ shortOn: "2027-01-22", gap: rs(205000), belowZero: rs(195000) }); // 70 + 200 + 15 - 4 x 120
  expect(p.offer.belowZero).toBe(rs(195000));
  expect(p.others).toEqual({ total: rs(15000), likelyLate: rs(15000) });
});

it("warns when money and a payment fall on the same day", () => {
  expect(previewPlan(base).sameDay).toEqual([]);
  expect(previewPlan({ ...base, asked: split(60000, 200000, FRI) }).sameDay).toEqual([{ date: FRI, paying: ["Payroll"] }]);
});

it("moves an offer of today to tomorrow, and covers later second payments", () => {
  expect(previewPlan({ ...base, asked: split(20000, 200000, today) }).revised!.split[0].date).toBe("2027-01-05");
  const far = previewPlan({ ...base, asked: split(20000, 200000, THU, addDays(today, 80)) });
  expect(far.until > addDays(today, 80)).toBe(true);
  expect(far.offer.end).toBe(rs(150000));
});

it("asks the buyer in their language, with exact amounts", () => {
  for (const language of ["en", "hi", "gu"] as const) {
    const text = renderPlanRequest({ language, bill: "SF-118", split: split(60000.5) });
    for (const part of ["SF-118", "₹60,000.50", "₹1,39,999.50"]) expect(text).toContain(part);
    expect(text.length).toBeLessThan(300); // the longest reply
  }
});
