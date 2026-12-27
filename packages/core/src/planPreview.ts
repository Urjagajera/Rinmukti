/**
 * M73: what a buyer's two-payment plan would do to the owner's cash, before anyone agrees to it.
 *
 * Every case is the normal day-by-day projection with one bill replaced: other buyers and the owner's own payments stay
 * exactly as forecast. Nothing here is saved, and no case says that money will arrive. All money is in paise.
 */
import { addDays } from "./common";
import type { Outgoing, OpenBill } from "./cashForecast";
import { buildCashWindow, compareCash } from "./cashScenario";

/** The furthest second payment that is compared. Later than this, too little of the cash is known. */
export const PLAN_PREVIEW_DAYS = 90;
const LEAST = 100; // the installment minimum, ₹1

export interface PlanPart { date: string; paise: number }
export type Split = [PlanPart, PlanPart];

export interface PlanCase {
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

export interface PlanPreview {
  today: string;
  until: string;
  keep: number;
  asked: Split;
  /** As forecast now, without the plan. */
  unchanged: PlanCase;
  offer: PlanCase;
  /** The split being considered: the owner's own, or the smallest first payment that works, on an earlier date if it has to be. Null when no such split exists. */
  revised: { split: Split; suggested: boolean; result: PlanCase } | null;
  /** The first payment, of the revised split if there is one, arrives only with the second. */
  late: PlanCase;
  /**
   * enough: the offer keeps the reserve. ask: the revised split does. more: the owner's own split does not, but `need` first would.
   * Otherwise what no split on these dates can fix:
   * before: short before the first payment. too_small: the bill is less than what is missing by then. after: short with all of it in.
   */
  verdict: "enough" | "ask" | "more" | "before" | "too_small" | "after";
  /** The smallest first payment that keeps the reserve until the second, on the dates considered. */
  need: number;
  /** Payments of the split that arrive on a day the owner must pay with it, so the order on that day matters. */
  sameDay: Array<{ date: string; paying: string[] }>;
  /** Counted in every case from other buyers, until the second payment. likelyLate: from buyers who often pay late. */
  others: { total: number; likelyLate: number };
}

export function previewPlan(input: {
  today: string;
  startBalance: number;
  keepAtLeast: number;
  outgoings: Outgoing[];
  bills: OpenBill[];
  invoiceId: number;
  asked: Split;
  /** The owner's own idea of a split, compared instead of the suggested one. */
  own?: Split;
}): PlanPreview {
  const { today, keepAtLeast, outgoings, invoiceId, asked, own } = input;
  const days = Math.max(30, ...[...asked, ...(own ?? [])].map((p) => (Date.parse(p.date) - Date.parse(today)) / 86_400_000 + 8));
  const bill = input.bills.find((b) => b.invoiceId === invoiceId);
  if (!bill) throw new RangeError("The bill is not open.");
  const rest = input.bills.filter((b) => b.invoiceId !== invoiceId);
  const keep = Math.round(keepAtLeast * 100);
  const window = (bills: OpenBill[]) => buildCashWindow(today, input.startBalance, keepAtLeast, bills, outgoings, days);
  const paying = (date: string) => [...new Set(outgoings.filter((o) => buildCashWindow(date, 0, 0, [], [o], 1).out[0]! > 0).map((o) => o.name))];

  const project = (bills: OpenBill[]) => compareCash(window(bills), 0, { kind: "all" }).expected;
  const judge = (p: ReturnType<typeof project>): PlanCase => {
    const lowest = Math.round(p.worst.balance * 100);
    return {
      shortOn: p.first?.date ?? null, paying: p.first ? paying(p.first.date) : [], lowest, lowestOn: p.worst.date,
      gap: Math.max(0, keep - lowest), belowZero: Math.max(0, -lowest), end: Math.round(p.end * 100),
    };
  };
  const withParts = (parts: PlanPart[]) => judge(project([...rest,
    ...parts.map((p): OpenBill => ({ ...bill, installment: true, promised: true, disputed: false, owed: p.paise / 100, expectedOn: p.date }))]));

  // Without this bill at all: what its two payments have to make up for.
  const bare = project(rest).days.map((d) => ({ date: d.date, missing: keep - Math.round(d.balance * 100) }));
  const total = asked[0].paise + asked[1].paise;
  const worst = (from: string | null, before: string | null) => Math.max(0, ...bare.filter((d) => (!from || d.date >= from) && (!before || d.date < before)).map((d) => d.missing));

  const offer = withParts(asked);
  const tomorrow = addDays(today, 1);
  // The buyer's own first date, or the day before the owner first runs short when that comes sooner.
  const short = bare.find((d) => d.missing > 0)?.date;
  const early = short && short <= asked[0].date ? addDays(short, -1) : asked[0].date;
  const [first, second] = own ? [own[0].date, own[1].date] : [early > tomorrow ? early : tomorrow, asked[1].date];
  const need = Math.max(LEAST, worst(first, second));
  const possible = first < second && need <= total - LEAST;

  let revised: PlanPreview["revised"] = null;
  if (own) revised = { split: own, suggested: false, result: withParts(own) };
  else if (offer.gap > 0 && possible) {
    const split: Split = [{ date: first, paise: need }, { date: second, paise: total - need }];
    const result = withParts(split);
    // Only a split that really works is worth asking the buyer for.
    if (result.gap === 0) revised = { split, suggested: true, result };
  }

  const verdict = offer.gap === 0 ? "enough" : revised && revised.result.gap === 0 ? "ask"
    : worst(null, first) > 0 ? "before" : !possible ? "too_small" : worst(second, null) > total ? "after" : "more";
  const split = revised?.split ?? asked;
  const counted = window(rest).receipts.filter((r) => r.date <= split[1].date);
  const add = (rows: typeof counted) => rows.reduce((n, r) => n + Math.round(r.amount * 100), 0);
  return {
    today, until: addDays(today, days - 1), keep, asked,
    unchanged: judge(project(input.bills)), offer, revised,
    late: withParts([{ date: split[1].date, paise: total }]),
    verdict, need,
    sameDay: split.map((p) => ({ date: p.date, paying: paying(p.date) })).filter((p) => p.paying.length),
    others: { total: add(counted), likelyLate: add(counted.filter((r) => r.high)) },
  };
}
