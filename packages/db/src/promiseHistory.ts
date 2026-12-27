/**
 * M77: how often a buyer kept the dates they promised. For the owner only, never for the buyer.
 *
 * - One promised date counts once, however many bills it covers, and only when all of them are settled.
 *   The late-payment score and the credit warnings count missed dates the same way.
 * - An approved installment plan has one promise behind it (see installments.ts), so it counts once too.
 * - Running, replaced and cancelled promises are left out. A dispute cancels a promise.
 */
import type { Db } from "./client";

/** Same window as the score. */
const DAYS = 90;

export interface PromiseHistory {
  settled: number;
  kept: number;
  missed: number;
  /** Missed, and what was promised is still not paid in full. The other missed ones were paid later. */
  unpaid: number;
  /** Days late, for the missed dates that were paid later: half of them took at most this long. Null when there are none. */
  typicalDelay: number | null;
}

export const NO_PROMISES: PromiseHistory = { settled: 0, kept: 0, missed: 0, unpaid: 0, typicalDelay: null };

/** By buyer id. A buyer without a settled date is not in the map. */
export async function promiseHistory(db: Db, sellerId: number, today: string, buyerId?: number): Promise<Map<number, PromiseHistory>> {
  const rows = (await db.query<PromiseHistory & { buyer: number }>(
    `with bills as (
       select p.buyer_id, p.promised_on, p.status, i.id, i.amount_paid, i.status as bill, i.paid_on,
              -- A missed plan owes the payments due by the missed date; any other promise owes the whole bill.
              coalesce((select (l.base_paid + (select sum((s->>'paise')::bigint) from jsonb_array_elements(l.schedule) s
                                                where (s->>'date')::date <= p.promised_on)) / 100.0
                          from installment_plans l where l.promise_id = p.id and l.status = 'missed'), i.amount) as owed
         from invoice_promises p join invoices i on i.id = p.invoice_id
        where p.seller_id = $1 and p.promised_on > $2::date - ${DAYS} and p.status in ('kept', 'broken', 'active')
          and ($3::bigint is null or p.buyer_id = $3)
     ), dates as (
       select buyer_id, bool_or(status = 'broken') as missed, bool_or(amount_paid < owed) as unpaid,
              -- The day the payments first covered it. An imported bill may have only the day it was paid in full.
              max(coalesce((select min(d.paid_on) from invoice_payments d where d.invoice_id = bills.id
                               and amount_paid - (select coalesce(sum(n.amount), 0) from invoice_payments n
                                                   where n.invoice_id = bills.id and n.paid_on > d.paid_on) >= owed),
                           case when bill = 'paid' then paid_on end)) - promised_on as days
         from bills group by buyer_id, promised_on having not bool_or(status = 'active')
     )
     select buyer_id::int as buyer, count(*)::int as settled, (count(*) filter (where not missed))::int as kept,
            (count(*) filter (where missed))::int as missed, (count(*) filter (where missed and unpaid))::int as unpaid,
            percentile_disc(0.5) within group (order by greatest(days, 0)) filter (where missed and not unpaid) as "typicalDelay"
       from dates group by buyer_id`,
    [sellerId, today, buyerId ?? null],
  )).rows;
  return new Map(rows.map(({ buyer, ...record }) => [buyer, record]));
}
