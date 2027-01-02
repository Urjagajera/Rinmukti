import { addDays } from "./common";
import { believableDate, outgoingDates, type Outgoing, type OpenBill } from "./cashForecast";

export interface CashWindow {
  today: string;
  until: string;
  startBalance: number;
  keepAtLeast: number;
  out: number[];
  /** What the owner pays, by name, on the days of `out`. */
  paying: Array<{ date: string; name: string }>;
  /** Every unpaid bill, or installment of one, whether or not its money is counted. In paise. */
  open: Array<{ key: string; invoice: string; buyer: string; code: string; paise: number; due: string; /** Null: no day that can be trusted. */ date: string | null; disputed: boolean; promised: boolean; callBlocked?: boolean }>;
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
  const paying: CashWindow["paying"] = [], open: CashWindow["open"] = [];
  for (const o of outgoings)
    for (const date of outgoingDates(o, today, until)) {
      const index = (Date.parse(date) - Date.parse(today)) / 86400000;
      out[index]! += Math.round(o.amount * 100);
      paying.push({ date, name: o.name });
    }
  const receipts: CashWindow["receipts"] = [];
  for (const b of bills) {
    const date = believableDate(b, today);
    open.push({
      key: `${b.invoiceId}@${b.expectedOn ?? ""}`, invoice: b.invoiceNumber ?? String(b.invoiceId), buyer: b.buyerName, code: b.buyerCode,
      paise: Math.round(b.owed * 100), due: b.dueDate, date, disputed: b.disputed, promised: b.promised, callBlocked: b.callBlocked,
    });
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
  return { today, until, startBalance, keepAtLeast, receipts, paying, open, out: out.map((n) => n / 100) };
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
  const { days: all, received, beyond, undated, outstanding, ...outcome } = decideCash(buildCashWindow(input.today, input.startBalance, input.keepAtLeast, input.bills, input.outgoings, days), []);
  const keep = Math.round(input.keepAtLeast * 100);
  return { outcome: outcome as CashOutcome, days: all.map((d) => ({ date: d.date, missing: keep - Math.round(d.balance * 100) })) };
}

/** M80: something the owner assumes. This much of a bill comes on this day, or (null) not in this window. The rest of the bill keeps its own day. */
export interface Decision { key: string; on: string | null; paise: number }

export interface DecidedCash extends CashOutcome {
  /** Arrives within the window; expected after it; has no day; and is still owed at its end. All in paise. */
  received: number;
  beyond: number;
  undated: number;
  outstanding: number;
  /** Balances at the end of each day, in rupees. */
  days: Array<{ date: string; balance: number }>;
}

/** The window with the owner's assumptions in place of the forecast for those bills only. Every rupee is counted once. */
export function decideCash(w: CashWindow, decisions: Decision[]): DecidedCash {
  const left = new Map(w.open.map((o) => [o.key, o.paise])), byDay = new Map<string, number>();
  const sum = { received: 0, beyond: 0, undated: 0 };
  const place = (paise: number, on: string | null) => {
    if (on === null) sum.undated += paise;
    else if (on > w.until) sum.beyond += paise;
    else { sum.received += paise; byDay.set(on, (byDay.get(on) ?? 0) + paise); }
  };
  for (const d of decisions) {
    const rest = (left.get(d.key) ?? -1) - d.paise;
    if (rest < 0 || d.paise < 0 || (d.on !== null &&
        (d.on < w.today || !/^\d{4}-\d{2}-\d{2}$/.test(d.on) || addDays(d.on, 0) !== d.on))) throw new RangeError("Choose an open bill, no more than it is worth, from today.");
    left.set(d.key, rest); place(d.paise, d.on);
  }
  for (const o of w.open) place(left.get(o.key)!, o.date);

  const keep = Math.round(w.keepAtLeast * 100);
  let balance = Math.round(w.startBalance * 100);
  const all = w.out.map((out, i) => {
    const date = addDays(w.today, i);
    return { date, paise: (balance += (byDay.get(date) ?? 0) - Math.round(out * 100)) };
  });
  const worst = all.reduce((a, b) => (a.paise <= b.paise ? a : b)), short = all.find((d) => d.paise < keep)?.date ?? null;
  return {
    shortOn: short, paying: [...new Set(w.paying.filter((p) => p.date === short).map((p) => p.name))], lowest: worst.paise, lowestOn: worst.date,
    gap: Math.max(0, keep - worst.paise), belowZero: Math.max(0, -worst.paise), end: balance,
    ...sum, outstanding: sum.beyond + sum.undated, days: all.map((d) => ({ date: d.date, balance: d.paise / 100 })),
  };
}

/** Bills it is fair to ask for before the first shortage: due by then, not disputed, not promised, and not already counted by then. Oldest first. */
const askable = (w: CashWindow, by: string) => w.open.filter((o) => !o.callBlocked && !o.disputed && !o.promised && o.paise > 0 && o.due <= by && (o.date === null || o.date > by)).sort((a, b) => a.due.localeCompare(b.due));

/** This buyer pays this much on a day, the oldest bill first. */
export function askBuyer(w: CashWindow, code: string, paise: number, on: string): Decision[] {
  let rest = paise;
  return askable(w, decideCash(w, []).shortOn ?? w.until).filter((o) => o.code === code).flatMap((o) => {
    const part = Math.min(rest, o.paise);
    rest -= part;
    return part > 0 ? [{ key: o.key, on, paise: part }] : [];
  });
}

export interface Call { code: string; buyer: string; paise: number; bills: number; /** The day before the shortage, or tomorrow. */ on: string; result: DecidedCash }

/** What happens if only one buyer pays all they can fairly be asked for, the most helpful first. Empty without a shortage. */
export function rankCalls(w: CashWindow): Call[] {
  const by = decideCash(w, []).shortOn;
  if (!by) return [];
  const before = addDays(by, -1), tomorrow = addDays(w.today, 1), on = before > tomorrow ? before : tomorrow;
  const buyers = new Map<string, CashWindow["open"]>();
  for (const o of askable(w, by)) buyers.set(o.code, [...(buyers.get(o.code) ?? []), o]);
  return [...buyers].map(([code, bills]) => ({
    code, buyer: bills[0]!.buyer, bills: bills.length, on, paise: bills.reduce((n, o) => n + o.paise, 0),
    result: decideCash(w, bills.map((o) => ({ key: o.key, on, paise: o.paise }))),
  })).sort((a, b) => (b.result.shortOn ?? "9").localeCompare(a.result.shortOn ?? "9") || a.result.gap - b.result.gap || b.paise - a.paise || a.code.localeCompare(b.code));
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
