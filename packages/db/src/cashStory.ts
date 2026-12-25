/**
 * M55: what came before each payment of the last 30 days. Read-only.
 *
 * Each recorded payment is counted once, against the last thing that happened on that bill before it. That says what
 * came first, never what caused the payment. The total is the overview's "received in the last 30 days".
 */
import type { Db } from "./client";

export type BeforePayment = "reminder" | "simulated_reminder" | "link" | "promise" | "follow_up" | "nothing";
const KINDS: BeforePayment[] = ["link", "promise", "follow_up", "reminder", "simulated_reminder", "nothing"];

/** An action longer ago than this is not shown as coming before the payment. */
const LOOKBACK_DAYS = 30;
const RECENT_SHOWN = 12;

export async function getCashStory(db: Db, sellerId: number, asOf: string) {
  const rows = (await db.query<{
    invoiceId: number; number: string; buyerCode: string; buyerName: string; amount: number; paidOn: string; source: "gateway" | "books_import" | "cash" | "bank";
    kind: BeforePayment; actionOn: string | null;
  }>(
    // A payment that was not made online has only a date, so only actions from before that day are certain to have come first.
    `with paid as (
       select p.id, p.invoice_id, p.amount, p.paid_on, p.source::text as source, i.invoice_number, b.buyer_code, b.name,
              coalesce(g.paid_at, p.paid_on::timestamp at time zone 'Asia/Kolkata') as moment
         from invoice_payments p join invoices i on i.id = p.invoice_id join buyers b on b.id = i.buyer_id
         left join invoice_gateway_payments g on g.id = p.gateway_payment_id
        where i.seller_id = $1 and p.paid_on > $2::date - 30 and p.paid_on <= $2::date
     )
     select paid.invoice_id::int as "invoiceId", paid.invoice_number as number, paid.buyer_code as "buyerCode", paid.name as "buyerName",
            paid.amount::float8 as amount, paid.paid_on::text as "paidOn", paid.source, coalesce(last.kind, 'nothing') as kind,
            (last.at at time zone 'Asia/Kolkata')::date::text as "actionOn"
       from paid left join lateral (
         select kind, at from (
           select case delivery when 'simulated' then 'simulated_reminder' else 'reminder' end as kind, sent_at as at from reminder_messages
            where seller_id = $1 and paid.invoice_id = any(invoice_ids) and delivery in ('simulated', 'submitted', 'delivered')
           union all
           select 'link', link_opened_at from reminder_messages
            where seller_id = $1 and paid.invoice_id = any(invoice_ids) and link_opened_at is not null
           union all
           select 'promise', made_at from invoice_promises where invoice_id = paid.invoice_id
           union all
           select 'follow_up', owner_done_at from invoice_reminders where invoice_id = paid.invoice_id and owner_done_at is not null
           union all
           select 'follow_up', attempted_at from voice_calls
            where invoice_id = paid.invoice_id and delivery = 'twilio' and reason = 'Twilio · completed'
         ) actions
         where at < paid.moment and at >= paid.moment - make_interval(days => ${LOOKBACK_DAYS})
         order by at desc, kind limit 1
       ) last on true
      order by paid.paid_on desc, paid.id desc`,
    [sellerId, asOf],
  )).rows;
  const paise = (xs: typeof rows) => xs.reduce((s, r) => s + Math.round(r.amount * 100), 0) / 100;
  return {
    lookbackDays: LOOKBACK_DAYS,
    total: { payments: rows.length, amount: paise(rows) },
    groups: KINDS.map((kind) => {
      const mine = rows.filter((r) => r.kind === kind);
      return { kind, payments: mine.length, amount: paise(mine) };
    }).filter((g) => g.payments > 0),
    recent: rows.slice(0, RECENT_SHOWN),
    demo: (await db.query("select 1 from sellers where id = $1 and udyam_number like 'UDYAM-DEMO-%'", [sellerId])).rows.length > 0,
  };
}
export type CashStory = Awaited<ReturnType<typeof getCashStory>>;
