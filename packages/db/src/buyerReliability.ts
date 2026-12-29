/**
 * M95: how a buyer has paid this business. Says nothing about who they are, and changes no limit or score.
 *
 * - The window and "late" are those of the credit score: bills settled in the last 180 days, late from the day after the due date.
 *   A bill that was disputed is left out. (Reminders allow a few days of grace first; that is a different question.)
 * - A bill whose payment was undone is unpaid again, so it leaves the count by itself.
 * - Promised dates come from promiseHistory.ts: one date counts once, over 90 days.
 */
import { paymentTrend, type CreditProfile } from "@rinmukti/core";
import type { Db } from "./client";
import { NO_PROMISES, promiseHistory } from "./promiseHistory";

export const PAID_WITHIN_DAYS = 180;
const SHOWN = 12;

export async function buyerReliability(db: Db, sellerId: number, buyerId: number, credit: CreditProfile, today: string) {
  const settled = (await db.query<{ id: number; number: string; paidOn: string; late: number }>(
    `select id::int, invoice_number as number, paid_on::text as "paidOn", greatest(0, paid_on - due_date) as late from invoices
      where seller_id = $1 and buyer_id = $2 and status = 'paid' and not disputed_in_past and paid_on > $3::date - ${PAID_WITHIN_DAYS} and paid_on <= $3::date
      order by paid_on desc, id desc`, [sellerId, buyerId, today])).rows;
  const counts = (await db.query<{ bills: number; disputedBefore: number; promisedDates: number; nextPromise: string | null }>(
    `select (select count(*)::int from invoices where seller_id = $1 and buyer_id = $2) as bills,
            (select count(*)::int from invoices where seller_id = $1 and buyer_id = $2 and status = 'paid' and disputed_in_past
                and paid_on > $3::date - ${PAID_WITHIN_DAYS} and paid_on <= $3::date) as "disputedBefore",
            count(distinct promised_on)::int as "promisedDates", min(promised_on)::text as "nextPromise"
       from invoice_promises where seller_id = $1 and buyer_id = $2 and status = 'active'`, [sellerId, buyerId, today])).rows[0]!;
  const late = settled.map((b) => b.late).filter((n) => n > 0).sort((a, b) => a - b);
  return {
    ...counts,
    settled: settled.length,
    onTime: settled.length - late.length,
    /** Half of the late bills were at most this late. Null when none was late. */
    typicalLate: late[Math.floor((late.length - 1) / 2)] ?? null,
    trend: paymentTrend(credit.history),
    outstanding: credit.outstanding, overdue: credit.overdue, disputed: credit.disputed,
    promises: (await promiseHistory(db, sellerId, today, buyerId)).get(buyerId) ?? NO_PROMISES,
    /** The bills behind the counts, latest first. */
    records: settled.slice(0, SHOWN),
  };
}
export type BuyerReliability = Awaited<ReturnType<typeof buyerReliability>>;
