/**
 * M78: can I take this order? A buyer who may already owe money wants more goods.
 *
 * Two questions that are easy to mix up are kept apart: how much advance keeps the buyer within their credit limit, and
 * how much advance, by which day, lets the owner pay for the goods. Every case is the normal day-by-day projection with
 * the order's own cost and payments added once. Nothing is saved, and no case says that money will arrive. All money is in paise.
 */
import { addDays } from "./common";
import type { Outgoing, OpenBill } from "./cashForecast";
import { cashOutcome, countedBy, payingOn, type CashOutcome } from "./cashScenario";
import { orderPreview, type CreditProfile } from "./credit";

/** How the order's own cost is named among the payments. The dashboard translates it. */
export const ORDER_COST = "this order’s cost";

export interface OrderTerms {
  order: number;
  /** What the owner thinks of asking for first, and when. Null: not decided. */
  advance: number | null;
  advanceOn: string | null;
  /** What it costs to supply the order, and when that has to be paid. Never guessed from the order's value. */
  cost: number;
  costOn: string;
  /** When the buyer pays what is left. */
  restOn: string;
}

export interface OrderPreview {
  today: string;
  until: string;
  keep: number;
  /** Includes the actual day used for the owner's advance, even when the field was blank. */
  terms: OrderTerms;
  /** Null when no limit is known, which is not a limit of zero. */
  limit: {
    /** Owed with this order on top, before any advance. */
    gross: number;
    /** Advance that keeps this order within the limit. */
    need: number;
    /** Owed once the owner's advance is in, and how much of this order is then still above the limit. */
    after: number;
    over: number;
    /** Above the limit before this order. No advance on the order changes it. */
    already: number;
  } | null;
  /** The smallest advance that keeps the reserve until the rest comes, if it arrives in time. */
  cashNeed: number;
  none: CashOutcome;
  /** The whole order on credit. */
  credit: CashOutcome;
  /** The owner's advance, when they gave one. */
  offer: CashOutcome | null;
  /** What to ask for instead: enough for the limit and for the cash, and early enough. Only when it really works. */
  ask: { paise: number; on: string; result: CashOutcome } | null;
  /** The best terms above, with the rest arriving late. */
  late: CashOutcome;
  lateOn: string;
  /**
   * fine: the owner's terms work. ask: `ask` does. dates: no earlier day for a partial advance. Otherwise what no advance can fix:
   * already: short without this order too. before: short before an advance could arrive. too_small: the order is worth less than what is
   * missing. after: short with all of it paid.
   */
  verdict: "fine" | "ask" | "dates" | "already" | "before" | "too_small" | "after";
  /** The advance arrives on a day the owner must pay with it, so the order on that day matters. */
  sameDay: { date: string; paying: string[] } | null;
  /** Counted in every case from bills already sent, until the rest is due. */
  others: { total: number; likelyLate: number };
}

export function previewOrder(input: {
  today: string;
  startBalance: number;
  keepAtLeast: number;
  outgoings: Outgoing[];
  bills: OpenBill[];
  credit: Pick<CreditProfile, "outstanding" | "available" | "limit">;
  terms: OrderTerms;
  /** Days added to the last payment in the late case. */
  lateBy: number;
}): OrderPreview {
  const { today, bills, credit, terms, lateBy } = input;
  const { order, cost, costOn, restOn } = terms;
  const advance = terms.advance ?? 0, tomorrow = addDays(today, 1), lateOn = addDays(restOn, lateBy);
  const last = [lateOn, costOn, terms.advanceOn ?? today].sort().at(-1)!;
  const days = Math.max(30, (Date.parse(last) - Date.parse(today)) / 86_400_000 + 8);

  const outgoings: Outgoing[] = cost > 0 ? [...input.outgoings, { id: 0, name: ORDER_COST, amount: cost / 100, firstDue: costOn, repeats: "once", paidThrough: null }] : input.outgoings;
  /** The order's payments, as bills expected on their day. */
  const paid = (paise: number, on: string): OpenBill[] => paise > 0
    ? [{ invoiceId: 0, buyerCode: "", buyerName: "", owed: paise / 100, dueDate: on, expectedOn: on, band: null, promised: true, disputed: false }] : [];
  const project = (receipts: OpenBill[]) => cashOutcome({ ...input, outgoings, bills: [...bills, ...receipts] }, days);
  const on = (first: number, firstOn: string, rest = restOn) => project([...paid(first, firstOn), ...paid(order - first, rest)]).outcome;

  const o = orderPreview(credit, order);
  const limit = credit.limit === null || o.advance === null ? null : {
    gross: o.gross, need: o.advance, after: o.gross - advance, over: Math.max(0, o.advance - advance), already: Math.max(0, credit.outstanding - credit.limit),
  };

  // The cost without any money from the order: what an advance has to make up for.
  const bare = project([]).days;
  const worst = (from: string | null, before: string | null) => Math.max(0, ...bare.filter((d) => (!from || d.date >= from) && (!before || d.date < before)).map((d) => d.missing));
  // The day the owner thinks of, or the day before they first run short when that comes sooner.
  const wished = terms.advanceOn ?? addDays(costOn < restOn ? costOn : restOn, -1), short = bare.find((d) => d.missing > 0 && d.date < restOn)?.date;
  const early = short && short <= wished ? addDays(short, -1) : wished;
  // An owner can explicitly agree on today. Never assume a same-day receipt.
  const by = terms.advanceOn === today ? today : early > tomorrow ? early : tomorrow;
  const advanceOn = terms.advanceOn ?? by;
  const cashNeed = worst(by, restOn), need = Math.max(cashNeed, limit?.need ?? 0);

  const none = cashOutcome(input, days).outcome;
  const whole = on(0, restOn), offer = advance > 0 ? on(advance, advanceOn) : null;
  const mine = offer ?? whole;
  const fine = mine.gap === 0 && !limit?.over;
  let ask: OrderPreview["ask"] = null;
  const datesClash = need > 0 && need < order && by >= restOn;
  if (!fine && !datesClash && need > 0 && need <= order) {
    const result = on(need, by);
    if (result.gap === 0) ask = { paise: need, on: by, result };
  }
  const best = ask ?? { paise: advance, on: advanceOn };
  const paying = offer ? payingOn(outgoings, advanceOn) : [];
  return {
    today, until: addDays(today, days - 1), keep: Math.round(input.keepAtLeast * 100),
    terms: offer ? { ...terms, advanceOn } : terms, limit, cashNeed,
    none, credit: whole, offer, ask, late: on(best.paise, best.on, lateOn), lateOn,
    verdict: fine ? "fine" : ask ? "ask" : datesClash ? "dates" : none.gap > 0 ? "already" : worst(null, by) > 0 ? "before" : need > order ? "too_small" : "after",
    sameDay: paying.length ? { date: advanceOn, paying } : null,
    others: countedBy(bills, today, restOn),
  };
}
