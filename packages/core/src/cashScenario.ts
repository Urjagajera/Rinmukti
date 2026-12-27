import { addDays } from "./common";
import { believableDate, outgoingDates, type Outgoing, type OpenBill } from "./cashForecast";

export interface CashWindow {
  today: string;
  until: string;
  startBalance: number;
  keepAtLeast: number;
  out: number[];
  receipts: Array<{
    invoice: string;
    buyer: string;
    code: string;
    source: "Installment" | "Promise" | "Estimate";
    amount: number;
    date: string;
    high: boolean;
  }>;
}

export function buildCashWindow(
  today: string,
  startBalance: number,
  keepAtLeast: number,
  bills: OpenBill[],
  outgoings: Outgoing[],
  days = 30,
): CashWindow {
  const until = addDays(today, days - 1);
  const out = Array<number>(days).fill(0);
  for (const o of outgoings)
    for (const date of outgoingDates(o, today, until)) {
      const index = (Date.parse(date) - Date.parse(today)) / 86400000;
      out[index]! += Math.round(o.amount * 100);
    }
  const receipts: CashWindow["receipts"] = [];
  for (const b of bills) {
    const date = believableDate(b, today);
    if (!date || date > until) continue;
    receipts.push({
      invoice: b.invoiceNumber ?? String(b.invoiceId),
      buyer: b.buyerName,
      code: b.buyerCode,
      source: b.installment ? "Installment" : b.promised ? "Promise" : "Estimate",
      amount: b.owed,
      date,
      high: b.band === "HIGH",
    });
  }
  receipts.sort((a, b) => a.date.localeCompare(b.date) || a.buyer.localeCompare(b.buyer));
  return { today, until, startBalance, keepAtLeast, receipts, out: out.map((n) => n / 100) };
}

/** What one case of a comparison comes to, in paise. The plan, order and scenario comparisons all report this. */
export interface CashOutcome {
  /** First day the balance ends below what the owner keeps, and what they pay that day. */
  shortOn: string | null;
  paying: string[];
  lowest: number;
  lowestOn: string;
  /** Missing to keep the reserve on the worst day. More than the shortfall below zero whenever a reserve is set. */
  gap: number;
  belowZero: number;
  end: number;
}

/** Names of what the owner pays on one day. */
export const payingOn = (outgoings: Outgoing[], date: string) => [...new Set(outgoings.filter((o) => outgoingDates(o, date, date).length > 0).map((o) => o.name))];

/** The normal day-by-day projection of these bills and payments, and what it comes to. `missing` is per day, in paise, and negative while there is room. */
export function cashOutcome(input: { today: string; startBalance: number; keepAtLeast: number; outgoings: Outgoing[]; bills: OpenBill[] }, days: number) {
  const { expected: p } = compareCash(buildCashWindow(input.today, input.startBalance, input.keepAtLeast, input.bills, input.outgoings, days), 0, { kind: "all" });
  const keep = Math.round(input.keepAtLeast * 100), lowest = Math.round(p.worst.balance * 100);
  const outcome: CashOutcome = {
    shortOn: p.first?.date ?? null, paying: p.first ? payingOn(input.outgoings, p.first.date) : [], lowest, lowestOn: p.worst.date,
    gap: Math.max(0, keep - lowest), belowZero: Math.max(0, -lowest), end: Math.round(p.end * 100),
  };
  return { outcome, days: p.days.map((d) => ({ date: d.date, missing: keep - Math.round(d.balance * 100) })) };
}

/** Money from bills already sent that a projection counts on by a day, in paise. likelyLate: from buyers who often pay late. */
export function countedBy(bills: OpenBill[], today: string, until: string) {
  const sum = (rows: OpenBill[]) => rows.reduce((n, b) => { const on = believableDate(b, today); return on && on <= until ? n + Math.round(b.owed * 100) : n; }, 0);
  return { total: sum(bills), likelyLate: sum(bills.filter((b) => b.band === "HIGH")) };
}

export type DelayScope = { kind: "all" | "high" } | { kind: "buyer"; code: string };

/** Shift future inflows only. Day 1 is today in IST. Calculations use integer paise. */
export function compareCash(window: CashWindow, delay: number, scope: DelayScope) {
  if (!Number.isInteger(delay) || delay < 0 || delay > 30) throw new RangeError("Choose 0 to 30 days.");
  const ledger = window.receipts.map((r) => {
    const applies = scope.kind === "buyer" ? scope.code === r.code : scope.kind === "high" ? r.high : true;
    return { ...r, delayedOn: applies ? addDays(r.date, delay) : r.date };
  });
  const dates = window.out.map((_, i) => addDays(window.today, i));
  const run = (key: "date" | "delayedOn") => {
    const byDay = new Map<string, number>();
    for (const r of ledger) byDay.set(r[key], (byDay.get(r[key]) ?? 0) + Math.round(r.amount * 100));
    let balance = Math.round(window.startBalance * 100),
      total = 0;
    const floor = Math.round(window.keepAtLeast * 100);
    const days = dates.map((date, i) => {
      const incoming = byDay.get(date) ?? 0;
      total += incoming;
      balance += incoming - Math.round(window.out[i]! * 100);
      return { date, incoming: incoming / 100, balance: balance / 100, gap: Math.max(0, floor - balance) / 100 };
    });
    const first = days.find((d) => d.gap > 0);
    const worst = days.reduce((a, b) => (a.balance <= b.balance ? a : b));
    return { days, first, worst, total: total / 100, end: balance / 100 };
  };
  const expected = run("date"),
    delayed = run("delayedOn");
  return {
    expected,
    delayed,
    ledger,
    pushedOut: Math.round((expected.total - delayed.total) * 100) / 100,
    outgoing: window.out.reduce((sum, n) => sum + Math.round(n * 100), 0) / 100,
  };
}
