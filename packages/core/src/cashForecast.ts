/**
 * Will the owner run short of cash? Day by day from the bank balance, the bills they have to pay and the
 * money buyers owe. Two cases:
 * - expected: every buyer pays on the date their record (or promise) suggests;
 * - careful:  the same, but bills likely to be late bring nothing.
 *
 * The forecast must not be hopeful. Money whose expected date has already passed has no believable date,
 * so it is not counted; nor are disputed bills or buyers without a record. Balances are at the end of the day.
 */
import { addDays, type RiskBand } from "./common";

export type Repeats = "once" | "weekly" | "monthly";

export interface Outgoing {
  id: number;
  name: string;
  amount: number;
  firstDue: string;
  repeats: Repeats;
  /** Payments up to this date are done. */
  paidThrough: string | null;
}

export interface OpenBill {
  /** Exclude from call suggestions only. The receivable still belongs in every forecast. */
  callBlocked?: boolean;
  invoiceNumber?: string;
  installment?: boolean;
  invoiceId: number;
  buyerCode: string;
  buyerName: string;
  owed: number;
  dueDate: string;
  expectedOn: string | null;
  band: RiskBand | null;
  promised: boolean;
  disputed: boolean;
}

/** Same day of the month; the last day when the month is shorter (31 Jan, 28 Feb, 31 Mar). */
function addMonths(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}

/** Dates this payment falls on between two dates (both included), leaving out those already paid. */
export function outgoingDates(o: Outgoing, from: string, to: string): string[] {
  const out: string[] = [];
  for (let k = 0; ; k++) {
    const date = k === 0 ? o.firstDue : o.repeats === "weekly" ? addDays(o.firstDue, 7 * k) : addMonths(o.firstDue, k);
    if (date > to || (k > 0 && o.repeats === "once")) return out;
    if (date >= from && (!o.paidThrough || date > o.paidThrough)) out.push(date);
  }
}

/** The day this bill's money can be counted on, or null. */
export function believableDate(b: OpenBill, today: string): string | null {
  if (b.disputed || !b.expectedOn || b.expectedOn < today) return null;
  if (b.expectedOn > today) return b.expectedOn;
  return b.promised || b.dueDate >= today ? today : null;
}

export interface CashCase {
  /** First day the balance ends below the amount to keep. */
  shortOn: string | null;
  lowest: number;
  lowestOn: string;
  /** Most that is missing on any day. */
  gap: number;
}

/** What the first short day is made of: startBalance + coming - going is that day's balance. Counted on the same case as the level. */
export interface Shortfall {
  by: string;
  /** The amount to keep minus the balance on that day. Later days can be worse: see gap. */
  missing: number;
  /** Money counted on by then, one row per buyer, largest first; `on` is the day the last of it lands. */
  coming: Array<{ buyerCode: string; buyerName: string; amount: number; on: string }>;
  going: Array<{ name: string; amount: number; on: string }>;
  /** Every buyer who can fairly be asked by then, largest first. `call` is the start of this list. */
  canHelp: Array<{ buyerCode: string; buyerName: string; amount: number; bills: number; oldestDue: string }>;
}

export interface CashForecast {
  today: string;
  until: string;
  startBalance: number;
  keepAtLeast: number;
  days: Array<{ date: string; expected: number; careful: number }>;
  weeks: Array<{ from: string; to: string; comingIn: number; comingInCareful: number; goingOut: number; endExpected: number; endCareful: number }>;
  expected: CashCase;
  careful: CashCase;
  /** short: even if buyers pay as expected. at_risk: only if likely-late buyers do not pay. */
  level: "short" | "at_risk" | "ok";
  /** Owed, but left out of both cases, with no believable date. */
  notCounted: { bills: number; amount: number };
  /** Fewest large buyers whose due bills, collected by the short day, keep the balance up. */
  call: { by: string; buyers: Array<{ buyerCode: string; buyerName: string; amount: number; bills: number }>; total: number; enough: boolean } | null;
  shortfall: Shortfall | null;
}

const paise = (n: number) => Math.round(n * 100) / 100;

export function forecastCash(input: {
  today: string;
  startBalance: number;
  keepAtLeast: number;
  weeksAhead: number;
  outgoings: Outgoing[];
  bills: OpenBill[];
}): CashForecast {
  const { today, startBalance, keepAtLeast, weeksAhead, bills } = input;
  const count = weeksAhead * 7;
  const dates = Array.from({ length: count }, (_, i) => addDays(today, i));
  const until = dates.at(-1)!;
  const index = new Map(dates.map((d, i) => [d, i]));

  const out = new Array<number>(count).fill(0);
  for (const o of input.outgoings) for (const d of outgoingDates(o, today, until)) out[index.get(d)!]! += o.amount;

  const believable = new Map(bills.map((b) => [b, believableDate(b, today)]));
  const safe = (b: OpenBill) => b.band !== "HIGH";

  /** Money in per day; bills in `collected` arrive on `by` whatever their own date. */
  const incoming = (careful: boolean, collected?: Set<number>, by?: string) => {
    const days = new Array<number>(count).fill(0);
    for (const b of bills) {
      const own = careful && !safe(b) ? null : believable.get(b)!;
      const date = collected?.has(b.invoiceId) ? by! : own;
      const i = date === null ? undefined : index.get(date);
      if (i !== undefined) days[i]! += b.owed;
    }
    return days;
  };
  const run = (inn: number[]) => {
    let balance = startBalance;
    return inn.map((x, i) => (balance = paise(balance + x - out[i]!)));
  };
  const judge = (balances: number[]): CashCase => {
    const lowest = Math.min(...balances);
    const first = balances.findIndex((b) => b < keepAtLeast);
    return {
      shortOn: first === -1 ? null : dates[first]!,
      lowest,
      lowestOn: dates[balances.indexOf(lowest)]!,
      gap: paise(Math.max(0, keepAtLeast - lowest)),
    };
  };

  const inExpected = incoming(false);
  const inCareful = incoming(true);
  const balExpected = run(inExpected);
  const balCareful = run(inCareful);
  const expected = judge(balExpected);
  const careful = judge(balCareful);
  const level = expected.shortOn ? "short" : careful.shortOn ? "at_risk" : "ok";

  let call: CashForecast["call"] = null;
  let shortfall: Shortfall | null = null;
  if (level !== "ok") {
    const useCareful = level === "at_risk";
    const by = (useCareful ? careful : expected).shortOn!;
    // Bills the owner can fairly ask for by then: due, not disputed, not already promised, not already counted.
    const groups = new Map<string, OpenBill[]>();
    for (const b of bills) {
      const own = useCareful && !safe(b) ? null : believable.get(b)!;
      if (b.callBlocked || b.disputed || b.promised || b.owed <= 0 || b.dueDate > by || (own !== null && own <= by)) continue;
      groups.set(b.buyerCode, [...(groups.get(b.buyerCode) ?? []), b]);
    }
    const sum = (list: OpenBill[]) => paise(list.reduce((s, b) => s + b.owed, 0));
    const ranked = [...groups.values()].sort((a, b) => sum(b) - sum(a) || a[0]!.buyerCode.localeCompare(b[0]!.buyerCode));
    const collected = new Set<number>();
    const chosen: OpenBill[][] = [];
    let enough = false;
    for (const g of ranked) {
      chosen.push(g);
      for (const b of g) collected.add(b.invoiceId);
      if (judge(run(incoming(useCareful, collected, by))).shortOn === null) { enough = true; break; }
    }
    call = {
      by,
      buyers: chosen.map((g) => ({ buyerCode: g[0]!.buyerCode, buyerName: g[0]!.buyerName, amount: sum(g), bills: g.length })),
      total: sum(chosen.flat()),
      enough,
    };

    const coming = new Map<string, Shortfall["coming"][number]>();
    for (const b of bills) {
      const on = useCareful && !safe(b) ? null : believable.get(b)!;
      if (on === null || on > by) continue;
      const c = coming.get(b.buyerCode);
      coming.set(b.buyerCode, { buyerCode: b.buyerCode, buyerName: b.buyerName, amount: paise((c?.amount ?? 0) + b.owed), on: c && c.on > on ? c.on : on });
    }
    shortfall = {
      by,
      missing: paise(keepAtLeast - (useCareful ? balCareful : balExpected)[index.get(by)!]!),
      coming: [...coming.values()].sort((a, b) => b.amount - a.amount),
      going: input.outgoings.flatMap((o) => outgoingDates(o, today, by).map((on) => ({ name: o.name, amount: o.amount, on }))).sort((a, b) => a.on.localeCompare(b.on)),
      canHelp: ranked.map((g) => ({
        buyerCode: g[0]!.buyerCode, buyerName: g[0]!.buyerName, amount: sum(g), bills: g.length, oldestDue: g.map((b) => b.dueDate).sort()[0]!,
      })),
    };
  }

  const add = (xs: number[]) => paise(xs.reduce((a, b) => a + b, 0));
  const none = bills.filter((b) => believable.get(b) === null);
  return {
    today, until, startBalance: paise(startBalance), keepAtLeast,
    days: dates.map((date, i) => ({ date, expected: balExpected[i]!, careful: balCareful[i]! })),
    weeks: Array.from({ length: weeksAhead }, (_, w) => {
      const a = w * 7;
      const z = a + 7;
      return {
        from: dates[a]!, to: dates[z - 1]!,
        comingIn: add(inExpected.slice(a, z)), comingInCareful: add(inCareful.slice(a, z)), goingOut: add(out.slice(a, z)),
        endExpected: balExpected[z - 1]!, endCareful: balCareful[z - 1]!,
      };
    }),
    expected, careful, level,
    notCounted: { bills: none.length, amount: add(none.map((b) => b.owed)) },
    call,
    shortfall,
  };
}
