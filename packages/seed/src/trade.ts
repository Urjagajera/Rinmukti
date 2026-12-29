/** M92. Fictional ledgers only. No production reader, model or provider. */
import { addDays } from "@rinmukti/core";
import { rng } from "./rng";

export const PRESETS = {
  smoke: { sellers: 5, buyersEach: 10, unseenFrom: 5 },
  full: { sellers: 100, buyersEach: 50, unseenFrom: 81 },
};
export type Preset = keyof typeof PRESETS;
export const DESIGN = {
  version: 2, start: "2024-01-01", tuneFrom: "2025-07-01", laterFrom: "2026-01-01", endExclusive: "2026-07-01",
  // Freeze the M54 defaults for this version even if production settings change.
  leadDays: 7, graceDays: 3,
};
export const DEFAULT_SEED = 92001;
const days = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86400000;
const habits = ["reliable", "late", "seasonal", "stressed", "partial", "dispute", "broken", "new", "deteriorating", "exposed"] as const;
type Action = "paid" | "disputed" | "resolved" | "promised" | "broken" | "approved" | "cancelled";
type Event = { on: string; action: Action; balance: number; allocation: number; payment?: string; promisedFor?: string };
export type Bill = { seller: string; buyer: string; invoice: string; issued: string; due: string; amount: number; events: Event[] };

export function generateSeller(index: number, preset: Preset, seed: number) {
  const r = rng(seed + index * 104729);
  const seller = "SIM-S" + index;
  const sector = r.pick(["textiles", "parts", "food", "packaging"] as const);
  const scale = { textiles: 3, parts: 5, food: 1, packaging: 2 }[sector];
  const usual = r.pick([7, 15, 30, 45]);
  const shock = r.int(60, 800);
  const buyers = [];
  for (let i = 0; i < PRESETS[preset].buyersEach; i++) {
    const buyer = seller + "-B" + (i + 1);
    // One new buyer per ten has two bills. Redistribute the other 18 across the nine established buyers.
    const habit = habits[(i + index) % habits.length]!;
    const fresh = habit === "new";
    const base = r.int(1000, 30000) * scale * (habit === "exposed" ? 6 : 1);
    const bills: Bill[] = [];
    const last = days(DESIGN.start, DESIGN.endExclusive) - 1;
    const first = fresh ? r.int(360, last - 30) : 0;
    const dates = Array.from({ length: fresh ? 2 : 22 }, () =>
      r.int(first, fresh ? Math.min(first + 70, last) : last)).sort((a,b) => a-b);
    for (const offset of dates) {
      const invoice = buyer + "-I" + (bills.length + 1);
      const issued = addDays(DESIGN.start, offset);
      const term = r.chance(.65) ? usual : r.pick([3, 7, 14, 30, 45, 60]);
      const due = addDays(issued, term);
      const amount = Math.round(base * r.int(40, 200) / 100) * 100; // paise
      const events: Event[] = [];
      let balance = amount;
      function event(day: number, action: Action, allocation = 0, promisedFor?: string) {
        const on = addDays(issued, day);
        if (on >= DESIGN.endExclusive) return;
        balance -= allocation;
        events.push({ on, action, balance, allocation, ...(allocation ? { payment: invoice+"-P"+events.length } : {}),
          ...(promisedFor ? { promisedFor } : {}) });
      }
      const stressed = habit === "stressed" || (offset >= shock && offset < shock + 60);
      const disputed = r.chance(habit === "dispute" ? .55 : .035);
      const broken = r.chance(habit === "broken" ? .7 : .055);
      let delay = r.int(-12, 6) + (r.chance(.06) ? r.int(10,45) : 0);
      if (habit === "reliable") delay -= 4;
      if (habit === "late") delay += 19;
      if (habit === "seasonal" && [3, 4, 9, 10].includes(Number(due.slice(5,7)))) delay += 24;
      if (habit === "deteriorating") delay += Math.floor(offset / 35);
      if (stressed) delay += r.int(12,50);
      if (broken || disputed) delay = Math.max(delay, 12);
      const settlement = Math.max(1, term + delay);
      if (disputed) {
        event(1, "disputed");
        if (r.chance(.85)) event(term + 4, "resolved");
      }
      if (broken) {
        event(1, "promised", 0, addDays(due, 2));
        event(term + 3, "broken");
      }
      if (settlement > 4 && r.chance(habit === "partial" ? .9 : .14)) {
        event(1, "approved");
        if (r.chance(.15)) event(2, "cancelled");
        event(r.int(2, settlement - 1), "paid", Math.floor(amount / 3));
      }
      if (!r.chance(stressed ? .15 : .02) && (!disputed || events.some(e => e.action === "resolved"))) event(settlement, "paid", balance);
      events.sort((a,b) => a.on.localeCompare(b.on));
      // Events were sampled independently. Replay allocations in event order.
      balance = amount;
      for (const e of events) e.balance = balance -= e.allocation;
      bills.push({ seller, buyer, invoice, issued, due, amount, events });
    }
    buyers.push({ buyer, bills, habit });
  }
  return { seller, sector, buyers, unseen: index >= PRESETS[preset].unseenFrom };
}

/** Fail closed on broken accounting and accidental pooling of two businesses. */
export function validateBills(bills: Bill[], payments = new Set<string>()) {
  const ids = new Set<string>();
  for (const b of bills) {
    if (b.seller !== bills[0]!.seller || b.buyer !== bills[0]!.buyer || !b.buyer.startsWith(b.seller+"-") ||
        !b.invoice.startsWith(b.buyer+"-") || ids.has(b.invoice)) throw Error("Mixed or duplicate invoice");
    ids.add(b.invoice);
    let balance = b.amount, previous = b.issued;
    for (const e of b.events) {
      if (e.on < previous || e.on >= DESIGN.endExclusive) throw Error("Invalid event date");
      previous = e.on;
      if (e.action === "paid") {
        if (!e.payment || payments.has(e.payment) || e.allocation <= 0) throw Error("Invalid or duplicate payment");
        payments.add(e.payment);
      } else if (e.allocation || e.payment) throw Error("Non-payment changed balance");
      balance -= e.allocation;
      if (balance < 0 || balance !== e.balance) throw Error("Incorrect balance");
    }
  }
}

function state(b: Bill, before: string) {
  let balance = b.amount, paidOn: string | null = null, disputed = false, broken = 0, parts = 0, plan = false;
  for (const e of b.events) {
    if (e.on >= before) break;
    if (e.action === "paid") {
      balance -= e.allocation;
      parts++;
      if (!balance) paidOn = e.on;
    }
    if (e.action === "disputed") disputed = true;
    if (e.action === "resolved") disputed = false;
    if (e.action === "broken") broken++;
    if (e.action === "approved") plan = true;
    if (e.action === "cancelled") plan = false;
  }
  return { balance, paidOn, disputed, broken, parts, plan };
}

export const checkpoint = (b: Bill) => addDays(b.issued, Math.max(1, days(b.issued,b.due) - DESIGN.leadDays));

/** Only the numeric predictors here may enter a model. Never pass labels, IDs or scenario truth. */
export function snapshot(target: Bill, bills: Bill[]) {
  const day = checkpoint(target);
  const current = state(target, day);
  let exposure = 0, overdue = 0, broken = 0, prior = 0, late = 0, previousAmount = 0;
  let latest: string | null = null, lastDelay: number | null = null;
  for (const b of bills) {
    if (b.seller !== target.seller || b.buyer !== target.buyer) throw Error("Mixed buyer history");
    if (b.issued >= day || b.invoice === target.invoice) continue;
    const s = state(b, day);
    exposure += s.balance;
    if (s.balance && b.due < day) overdue++;
    broken += s.broken;
    if (s.paidOn) {
      prior++;
      previousAmount += b.amount;
      const delay = days(b.due, s.paidOn);
      if (delay > DESIGN.graceDays) late++;
      if (!latest || latest < s.paidOn) { latest = s.paidOn; lastDelay = delay; }
    }
  }
  return { amount: target.amount, outstanding: current.balance, termDays: days(target.issued,target.due),
    partPayments: current.parts, approvedPlan: current.plan, prior, exposure, overdue, broken, lastDelay,
    lateShare: prior ? late / prior : null, relativeSize: prior ? target.amount * prior / previousAmount : null };
}

export function example(b: Bill, bills: Bill[], unseen: boolean) {
  const day = checkpoint(b);
  const split = unseen ? "unseen" : day < DESIGN.tuneFrom ? "train" : day < DESIGN.laterFrom ? "tune" : "later";
  const until = split === "train" ? DESIGN.tuneFrom : split === "tune" ? DESIGN.laterFrom : DESIGN.endExclusive;
  const deadline = addDays(b.due, DESIGN.graceDays);
  if (deadline >= DESIGN.endExclusive) return { excluded: "undecided" } as const;
  if (deadline >= until) return { excluded: "crossesBoundary" } as const;
  if (!state(b,day).balance) return { excluded: "alreadyPaid" } as const;
  const end = state(b,until);
  if (end.disputed) return { excluded: "disputed" } as const;
  return { split, day, features: snapshot(b,bills), late: !end.paidOn || end.paidOn > deadline,
    delay: end.paidOn ? days(b.due,end.paidOn) : null } as const;
}
