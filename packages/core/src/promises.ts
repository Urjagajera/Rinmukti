/**
 * Promise-to-pay rules (PS01: "Every promise tracked; a broken promise auto-flags the next action or
 * the manager, and overdue promises are routed").
 *
 * A promise counts only gateway-confirmed money. It is KEPT as soon as confirmed payments since it was
 * made cover the promised amount; it becomes BROKEN (or PARTLY_KEPT) once the promised date plus a
 * grace day has passed without that.
 */

export type PromiseStatus = "OPEN" | "KEPT" | "PARTLY_KEPT" | "BROKEN" | "CANCELLED";

export interface PromiseFacts {
  amountPaise: number;
  promisedDate: string; // YYYY-MM-DD (India date)
  paidSinceMadePaise: number; // gateway-confirmed payments on the case since the promise was made
}

export interface PromisePolicy {
  graceDays: number;
  maxDaysAhead: number;
  /** Broken promises within this many days that make the next one go to the manager. */
  repeatWindowDays: number;
  repeatThreshold: number;
}

export const DEFAULT_PROMISE_POLICY: PromisePolicy = {
  graceDays: 1,
  maxDaysAhead: 30,
  repeatWindowDays: 90,
  repeatThreshold: 2,
};

const addDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Status of an open promise on `today` (India date). Returns OPEN while it can still be kept. */
export function evaluatePromise(p: PromiseFacts, today: string, policy = DEFAULT_PROMISE_POLICY): PromiseStatus {
  if (p.paidSinceMadePaise >= p.amountPaise) return "KEPT";
  const deadline = addDays(p.promisedDate, policy.graceDays);
  if (today <= deadline) return "OPEN";
  return p.paidSinceMadePaise > 0 ? "PARTLY_KEPT" : "BROKEN";
}

export interface PromiseValidation {
  ok: boolean;
  problem: string | null;
}

export function validateNewPromise(
  p: { amountPaise: number; promisedDate: string; maxAmountPaise: number },
  today: string,
  policy = DEFAULT_PROMISE_POLICY,
): PromiseValidation {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.promisedDate) || Number.isNaN(Date.parse(`${p.promisedDate}T00:00:00Z`))) {
    return { ok: false, problem: "promised date must be YYYY-MM-DD" };
  }
  if (p.promisedDate < today) return { ok: false, problem: "promised date is in the past" };
  if (p.promisedDate > addDays(today, policy.maxDaysAhead)) {
    return { ok: false, problem: `promised date is more than ${policy.maxDaysAhead} days away` };
  }
  if (!Number.isInteger(p.amountPaise) || p.amountPaise < 100) return { ok: false, problem: "amount must be at least ₹1" };
  if (p.amountPaise > p.maxAmountPaise) return { ok: false, problem: "amount is more than the total due" };
  return { ok: true, problem: null };
}

export type EscalationOwner = "AGENT" | "L2_MANAGER" | "L1_MANAGER";

export interface NextAction {
  owner: EscalationOwner;
  action: string;
  /** Move a digital-track case to a field visit. */
  moveToField: boolean;
}

/**
 * What happens after a promise is broken. The first miss goes back to whoever works the case;
 * repeated misses go to the branch manager, so nothing is left with an agent who cannot fix it.
 */
export function nextActionForBroken(
  ctx: { brokenInWindow: number; channel: "FIELD" | "DIGITAL"; partlyPaid: boolean },
  policy = DEFAULT_PROMISE_POLICY,
): NextAction {
  if (ctx.brokenInWindow >= policy.repeatThreshold) {
    return {
      owner: "L2_MANAGER",
      action: `${ctx.brokenInWindow} promises broken in ${policy.repeatWindowDays} days: review the case (repayment ability, restructuring, or reassignment)`,
      moveToField: false,
    };
  }
  if (ctx.channel === "DIGITAL") {
    return {
      owner: "AGENT",
      action: ctx.partlyPaid
        ? "Part paid after a missed promise: move to a field visit to agree the balance"
        : "Promise missed on the digital track: move to a field visit",
      moveToField: true,
    };
  }
  return {
    owner: "AGENT",
    action: ctx.partlyPaid
      ? "Part paid: call within contact hours to agree a date for the balance"
      : "Promise missed: call within contact hours, then visit if there is no new date",
    moveToField: false,
  };
}

export type DisputeReason = "ALREADY_PAID" | "AMOUNT_WRONG" | "NOT_MY_LOAN" | "HARASSMENT" | "OTHER";

export const DISPUTE_REASONS: DisputeReason[] = ["ALREADY_PAID", "AMOUNT_WRONG", "NOT_MY_LOAN", "HARASSMENT", "OTHER"];

/**
 * Disputes go to whoever can resolve them. Complaints about agent conduct never go back to the
 * agent's own chain: they go to the Level-1 manager (grievance side).
 */
export function disputeOwner(reason: DisputeReason): { owner: EscalationOwner; action: string } {
  switch (reason) {
    case "ALREADY_PAID":
      return { owner: "L2_MANAGER", action: "Borrower says already paid: check receipts and the payment gateway, then correct the account" };
    case "AMOUNT_WRONG":
      return { owner: "L2_MANAGER", action: "Borrower disputes the amount: reconcile the loan statement and explain the dues in writing" };
    case "NOT_MY_LOAN":
      return { owner: "L1_MANAGER", action: "Borrower denies the loan: verify KYC and the loan agreement before any further contact" };
    case "HARASSMENT":
      return { owner: "L1_MANAGER", action: "Complaint about recovery conduct: handle through grievance redressal; review the agent's contact log" };
    default:
      return { owner: "L2_MANAGER", action: "Review the borrower's dispute and record a decision" };
  }
}
