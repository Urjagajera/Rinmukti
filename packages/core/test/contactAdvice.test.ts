import { describe, expect, it } from "vitest";
import { approachFor, approachTo, type ContactFacts } from "../src";

const facts = (f: Partial<ContactFacts> = {}): ContactFacts =>
  ({ optedOut: false, last: null, reply: null, missedDates: 0, paidBills: 8, lateBills: 0, overdueDays: 6, ...f });

describe("M79: how to approach a buyer", () => {
  it("goes gently on a loyal buyer's first delay, and only while it is fresh", () => {
    expect(approachTo(facts())).toBe("gentle");
    expect(approachTo(facts({ overdueDays: 0 }))).toBe("usual"); // nothing is late
    expect(approachTo(facts({ overdueDays: 31 }))).toBe("usual");
    expect(approachTo(facts({ lateBills: 1 }))).toBe("usual"); // not the first one
    expect(approachTo(facts({ paidBills: 4 }))).toBe("usual"); // not long-standing
  });

  it("says when there is too little history instead of guessing", () => {
    expect(approachTo(facts({ paidBills: 2 }))).toBe("limited");
    expect(approachTo(facts({ paidBills: 0, missedDates: 1 }))).toBe("limited");
  });

  it("lets the stronger reason win: stop, an unsure message, a reply, then missed dates", () => {
    const all = facts({ missedDates: 2, reply: { kind: "callback", on: "2026-12-20" }, last: { on: "2026-12-22", channel: "EMAIL", unsure: true }, optedOut: true });
    expect(approachTo(all)).toBe("stopped");
    expect(approachTo({ ...all, optedOut: false })).toBe("unsure");
    expect(approachTo({ ...all, optedOut: false, last: { ...all.last!, unsure: false } })).toBe("reply");
    expect(approachTo({ ...all, optedOut: false, last: null, reply: null })).toBe("missed");
  });

  it("waits when every bill is on hold, and never softens a stop", () => {
    const holds = [{ bill: "A1", kind: "dispute" as const, on: "2026-12-20" }];
    expect(approachFor({ approach: "gentle", holds }, ["A1"])).toBe("held");
    expect(approachFor({ approach: "gentle", holds }, ["A1", "A2"])).toBe("gentle");
    expect(approachFor({ approach: "stopped", holds }, ["A1"])).toBe("stopped");
    expect(approachFor({ approach: "usual", holds: [] }, [])).toBe("usual");
  });
});
