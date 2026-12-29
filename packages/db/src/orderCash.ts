/** M78: the facts behind an order preview, read together. Read only: no order, payment or limit is saved. */
import { addDays, parseCreditAmount, PLAN_PREVIEW_DAYS, previewOrder, type OrderPreview } from "@rinmukti/core";
import { readCashFacts } from "./cash";
import type { Db } from "./client";
import { buyerCredit } from "./credit";
import { RuleError } from "./errors";

/** Used for the late case when this buyer has not paid late lately. An example, not an estimate. */
const LATE_DAYS = 15;
const MOST_LATE_DAYS = 60;

/** As typed by the owner. */
export interface OrderQuestion { order: string; advance?: string; advanceOn?: string; cost: string; costOn: string; restOn: string }

export type OrderCash =
  | { ready: false; reason: "no_balance" }
  | ({ ready: true; /** Age in days, when the owner should type the balance again. */ oldBalance: number | null; noOutgoings: boolean;
      /** The late case is as late as this buyer's slowest recent bill. Null: an example of 15 days. */ slowest: { days: number; bills: number } | null } & OrderPreview);

const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(`${d}T00:00:00Z`).toJSON()?.slice(0, 10) === d;

export async function getOrderCash(db: Db, sellerId: number, code: string, today: string, q: OrderQuestion): Promise<OrderCash> {
  const order = parseCreditAmount(q.order), cost = parseCreditAmount(q.cost), advance = q.advance ? parseCreditAmount(q.advance) : 0;
  if (!order || cost === null || advance === null) throw new RuleError("Enter the order, its cost and any advance as amounts.");
  if (advance > order) throw new RuleError("The advance cannot be more than the order.");
  const advanceOn = q.advanceOn || null, last = addDays(today, PLAN_PREVIEW_DAYS);
  if ([q.costOn, q.restOn, ...(advanceOn ? [advanceOn] : [])].some((d) => !isDate(d) || d < today || d > last)) throw new RuleError("Choose dates from today, within 90 days.");
  if (advance && advance < order && (advanceOn ?? addDays(today, 1)) >= q.restOn) throw new RuleError("The rest has to come after the advance.");

  return db.transaction(async (tx): Promise<OrderCash> => {
    await tx.exec("set transaction isolation level repeatable read");
    const credit = (await buyerCredit(tx, sellerId, today)).find((b) => b.code === code);
    if (!credit) throw new RuleError("Buyer unavailable.");
    const facts = await readCashFacts(tx, sellerId, today);
    if (!facts.balance) return { ready: false, reason: "no_balance" };
    const slowest = Math.min(MOST_LATE_DAYS, Math.max(0, ...credit.history.map((h) => h.lateness)));
    return {
      ready: true, oldBalance: facts.balance.askAgain ? facts.balance.age : null, noOutgoings: facts.cash.outgoings.length === 0,
      slowest: slowest ? { days: slowest, bills: credit.history.length } : null,
      ...previewOrder({ ...facts.cash, today, credit, lateBy: slowest || LATE_DAYS, terms: { order, cost, costOn: q.costOn, restOn: q.restOn, advance: advance || null, advanceOn } }),
    };
  });
}
