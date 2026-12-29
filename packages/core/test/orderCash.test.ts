import { describe, expect, it } from "vitest";
import { addDays, creditProfile, previewOrder, type OpenBill, type Outgoing } from "../src";

// M78, with the example in docs/features.md. Monday 4 January 2027, in paise.
const today = "2027-01-04", WED = "2027-01-06", THU = "2027-01-07", FRI = "2027-01-08", LATER = "2027-01-20";
const rs = (n: number) => Math.round(n * 100);
const credit = (outstanding: number, limit: number | null) =>
  creditProfile({ outstanding: rs(outstanding), overdue: 0, disputed: 0, oldestDays: 0, brokenDates: 0, history: [], ownerLimit: limit === null ? null : rs(limit) });
const base = {
  today, startBalance: 30000, keepAtLeast: 10000, outgoings: [] as Outgoing[], bills: [] as OpenBill[], credit: credit(180000, 200000), lateBy: 15,
  terms: { order: rs(100000), advance: null as number | null, advanceOn: THU as string | null, cost: rs(60000), costOn: FRI, restOn: LATER },
};
const terms = (t: Partial<typeof base.terms>) => ({ ...base, terms: { ...base.terms, ...t } });

describe("the roadmap's examples", () => {
  it("asks for ₹80,000 to stay within the credit limit", () => {
    expect(previewOrder(base).limit).toEqual({ gross: rs(280000), need: rs(80000), after: rs(280000), over: rs(80000), already: 0 });
    expect(previewOrder(terms({ advance: rs(80000) })).limit).toMatchObject({ after: rs(200000), over: 0 });
  });
  it("is ₹30,000 below zero without an advance, and ₹50,000 up with one that clears first", () => {
    expect(previewOrder(base).credit).toMatchObject({ shortOn: FRI, lowest: rs(-30000), lowestOn: FRI, gap: rs(40000), belowZero: rs(30000), end: rs(70000) });
    expect(previewOrder(terms({ advance: rs(80000) }))).toMatchObject({ verdict: "fine", ask: null, offer: { shortOn: null, gap: 0, lowest: rs(30000), end: rs(70000) } });
  });
  it("keeps the advance for the limit apart from the advance for cash, and asks for the larger", () => {
    expect(previewOrder(base)).toMatchObject({ verdict: "ask", limit: { need: rs(80000) }, cashNeed: rs(40000), ask: { paise: rs(80000), on: THU, result: { gap: 0 } } });
    expect(previewOrder({ ...base, credit: credit(0, 500000) })).toMatchObject({ verdict: "ask", limit: { need: 0 }, cashNeed: rs(40000), ask: { paise: rs(40000), on: THU } });
  });
  it("warns when the advance comes after the cost, though the order fits the limit", () => {
    const p = previewOrder(terms({ advance: rs(80000), advanceOn: "2027-01-12" }));
    expect(p).toMatchObject({ verdict: "ask", limit: { over: 0 }, offer: { shortOn: FRI, belowZero: rs(30000) }, ask: { paise: rs(80000), on: THU } });
  });
});

it("counts the order's money once, and the cost once", () => {
  for (const advance of [null, 1, rs(33333.33), rs(80000), rs(100000)]) {
    const p = previewOrder(terms({ advance }));
    expect((p.offer ?? p.credit).end - p.none.end).toBe(rs(40000));
    expect(p.late.end).toBe(p.credit.end);
  }
});

it("leaves the forecast without the order untouched", () => {
  const other: OpenBill = { invoiceId: 2, buyerCode: "S", buyerName: "Other", owed: 15000, dueDate: FRI, expectedOn: FRI, band: null, promised: false, disputed: false };
  const before = JSON.stringify(other), p = previewOrder({ ...base, bills: [other] });
  expect(p.none).toMatchObject({ gap: 0, end: rs(45000) });
  expect(p.cashNeed).toBe(rs(25000));
  expect(JSON.stringify(other)).toBe(before);
});

describe("the credit limit", () => {
  it("zero means pay everything first, and an unknown limit is not zero", () => {
    expect(previewOrder({ ...base, credit: credit(0, 0) })).toMatchObject({ limit: { need: rs(100000), already: 0 }, ask: { paise: rs(100000) } });
    expect(previewOrder({ ...base, credit: credit(180000, null) })).toMatchObject({ limit: null, ask: { paise: rs(40000) } });
  });
  it("full payment first does not remove what is already over it", () => {
    expect(previewOrder({ ...base, credit: credit(250000, 200000) }).limit).toMatchObject({ need: rs(100000), already: rs(50000) });
    expect(previewOrder({ ...base, credit: credit(250000, 200000), terms: { ...base.terms, advance: rs(100000) } })).toMatchObject({ verdict: "fine", limit: { over: 0, already: rs(50000) } });
  });
});

describe("says when no advance can help", () => {
  it("the cost falls due before any advance could arrive", () => {
    expect(previewOrder(terms({ costOn: today }))).toMatchObject({ verdict: "before", ask: null });
  });
  it("the order is worth less than what is missing", () => {
    expect(previewOrder({ ...base, credit: credit(0, null), terms: { ...base.terms, order: rs(35000) } })).toMatchObject({ verdict: "too_small", ask: null });
  });
  it("cash is short on a later day, with all of the order paid", () => {
    const loan: Outgoing = { id: 1, name: "Loan", amount: 200000, firstDue: "2027-01-25", repeats: "once", paidThrough: null };
    expect(previewOrder({ ...base, startBalance: 100000, outgoings: [loan] })).toMatchObject({ verdict: "already", none: { shortOn: "2027-01-25", paying: ["Loan"] } });
    expect(previewOrder({ ...base, startBalance: 230000, outgoings: [loan], terms: { ...base.terms, cost: rs(130000) } })).toMatchObject({ verdict: "after", none: { gap: 0 } });
  });
});

it("moves the rest later by the days given, and covers them", () => {
  const rent: Outgoing = { id: 1, name: "Rent", amount: 45000, firstDue: "2027-01-22", repeats: "once", paidThrough: null };
  const p = previewOrder({ ...base, outgoings: [rent], terms: { ...base.terms, advance: rs(80000), restOn: addDays(today, 85) }, lateBy: 40 });
  expect(p.until >= addDays(today, 125)).toBe(true);
  const q = previewOrder({ ...base, outgoings: [rent], terms: { ...base.terms, advance: rs(80000) } });
  expect(q).toMatchObject({ offer: { gap: 0, shortOn: null }, late: { shortOn: "2027-01-22", paying: ["Rent"] }, lateOn: "2027-02-04" });
});

it("says when the advance and a payment fall on the same day, and names the order's own cost", () => {
  expect(previewOrder(terms({ advance: rs(80000), advanceOn: FRI })).sameDay).toEqual({ date: FRI, paying: ["this order’s cost"] });
  expect(previewOrder(terms({ advance: rs(80000), advanceOn: WED })).sameDay).toBeNull();
});

it.each([today, "2027-01-05"])("does not suggest a partial advance on or after the balance date %s", (restOn) => {
  expect(previewOrder(terms({ restOn, advanceOn: null }))).toMatchObject({ ask: null, verdict: "dates" });
});

it("allows an explicit advance today before tomorrow's balance and a single full prepayment", () => {
  expect(previewOrder(terms({ restOn: "2027-01-05", advanceOn: today, advance: rs(80000) })).verdict).toBe("fine");
  expect(previewOrder(terms({ restOn: today, advanceOn: today, advance: rs(100000) })).verdict).toBe("fine");
});

it("returns the actual date used for an undated advance so the displayed terms reproduce the projection", () => {
  const p = previewOrder(terms({ advance: rs(80000), advanceOn: null }));
  expect(p.terms.advanceOn).toBe(THU);
  expect(previewOrder(terms(p.terms)).offer).toEqual(p.offer);
  expect(p.offer!.lowest).toBe(rs(30000));
  expect(previewOrder(terms({ advance: rs(80000), advanceOn: today })).offer!.lowest).toBe(rs(50000));
});
