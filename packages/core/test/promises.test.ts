import { describe, expect, it } from "vitest";
import { disputeOwner, evaluatePromise, nextActionForBroken, validateNewPromise } from "../src";

describe("evaluatePromise", () => {
  const p = { amountPaise: 500_000, promisedDate: "2027-01-10", paidSinceMadePaise: 0 };
  it("stays open until the promised date plus one grace day", () => {
    expect(evaluatePromise(p, "2027-01-10")).toBe("OPEN");
    expect(evaluatePromise(p, "2027-01-11")).toBe("OPEN");
    expect(evaluatePromise(p, "2027-01-12")).toBe("BROKEN");
  });
  it("is kept as soon as confirmed payments cover it, even early", () => {
    expect(evaluatePromise({ ...p, paidSinceMadePaise: 500_000 }, "2027-01-05")).toBe("KEPT");
  });
  it("is partly kept when some money arrived but not enough", () => {
    expect(evaluatePromise({ ...p, paidSinceMadePaise: 200_000 }, "2027-01-12")).toBe("PARTLY_KEPT");
  });
});

describe("validateNewPromise", () => {
  const ok = { amountPaise: 300_000, promisedDate: "2027-01-10", maxAmountPaise: 1_000_000 };
  it("accepts a sensible promise", () => expect(validateNewPromise(ok, "2027-01-05").ok).toBe(true));
  it.each([
    [{ ...ok, promisedDate: "2027-01-04" }, /past/],
    [{ ...ok, promisedDate: "2027-03-01" }, /more than 30 days/],
    [{ ...ok, promisedDate: "10-01-2027" }, /YYYY-MM-DD/],
    [{ ...ok, amountPaise: 50 }, /at least/],
    [{ ...ok, amountPaise: 2_000_000 }, /more than the total due/],
  ])("rejects %o", (input, msg) => {
    expect(validateNewPromise(input, "2027-01-05").problem).toMatch(msg);
  });
});

describe("nextActionForBroken", () => {
  it("first miss goes back to the agent; digital cases move to the field", () => {
    expect(nextActionForBroken({ brokenInWindow: 1, channel: "FIELD", partlyPaid: false })).toMatchObject({ owner: "AGENT", moveToField: false });
    expect(nextActionForBroken({ brokenInWindow: 1, channel: "DIGITAL", partlyPaid: false })).toMatchObject({ owner: "AGENT", moveToField: true });
  });
  it("repeated misses go to the branch manager", () => {
    const a = nextActionForBroken({ brokenInWindow: 2, channel: "FIELD", partlyPaid: false });
    expect(a.owner).toBe("L2_MANAGER");
    expect(a.action).toMatch(/2 promises broken in 90 days/);
  });
});

describe("disputeOwner", () => {
  it("routes conduct complaints away from the agent's own chain", () => {
    expect(disputeOwner("HARASSMENT").owner).toBe("L1_MANAGER");
    expect(disputeOwner("ALREADY_PAID").owner).toBe("L2_MANAGER");
  });
});
