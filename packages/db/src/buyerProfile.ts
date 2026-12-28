/** M42: one buyer on one page: what they owe, how they pay, and everything that happened, newest first. */
import { buyerCredit } from "./credit";
import type { Db } from "./client";
import { NotFoundError } from "./errors";
import { getReceivables } from "./invoices";
import { NO_PROMISES, promiseHistory } from "./promiseHistory";

export type BuyerEventKind =
  | "bill" | "payment" | "reminder" | "call" | "whatsapp" | "task" | "promise" | "promise_result" | "plan" | "dispute" | "dispute_resolved" | "proof";

export interface BuyerEvent {
  /** IST, "YYYY-MM-DD" when only the date is known, else "YYYY-MM-DD HH:MM". */
  at: string;
  kind: BuyerEventKind;
  detail: string;
  bill: string | null;
  amount: number | null;
}

const EVENTS_SHOWN = 100;

export async function getBuyerProfile(db: Db, sellerId: number, code: string, today: string) {
  const buyer = (await db.query<{
    id: number; code: string; name: string; contact: string | null; phone: string | null; email: string | null; city: string | null; gstin: string | null;
    language: string; whatsappOptIn: boolean; optedOut: boolean; paidBills: number; since: string | null;
  }>(
    `select b.id::int, b.buyer_code as code, b.name, b.contact_name as contact, b.phone, b.email, b.city, b.gstin,
            b.preferred_language as language, b.whatsapp_opt_in as "whatsappOptIn", b.opted_out_at is not null as "optedOut",
            (select count(*)::int from invoices i where i.buyer_id = b.id and i.status = 'paid') as "paidBills",
            (select min(i.invoice_date)::text from invoices i where i.buyer_id = b.id) as since
       from buyers b where b.seller_id = $1 and b.buyer_code = $2`,
    [sellerId, code.toUpperCase()],
  )).rows[0];
  if (!buyer) throw new NotFoundError("No such buyer");
  const { id, ...profile } = buyer;

  const { items, matched } = await getReceivables(db, sellerId, today, { buyerCode: buyer.code });
  const credit = (await buyerCredit(db, sellerId, today)).find((b) => b.code === buyer.code)!;

  // Every branch is tied to the buyer found above, so another business's records cannot appear.
  const ist = (column: string) => `to_char(${column} at time zone 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI:SS.US')`;
  const events = (await db.query<{ at: string; kind: BuyerEventKind; detail: string; bill: string | null; amount: string | null }>(
    `select left(stamp, 16) as at, kind, detail, bill, amount::text from (
       select invoice_date::text as stamp, 'bill' as kind, concat('Due ', to_char(due_date, 'DD Mon YYYY')) as detail,
              invoice_number as bill, amount, id from invoices where buyer_id = $1
       union all
       select coalesce(${ist("g.paid_at")}, p.paid_on::text), 'payment',
              case p.source when 'gateway' then 'Paid online, receipt ' || g.receipt_no when 'cash' then 'Cash' when 'bank' then 'Bank transfer or cheque' else 'Recorded from your books' end, i.invoice_number, p.amount, p.id
         from invoice_payments p join invoices i on i.id = p.invoice_id left join invoice_gateway_payments g on g.id = p.gateway_payment_id
        where i.buyer_id = $1
       union all
       select ${ist("sent_at")}, 'reminder',
              concat(case channel when 'WHATSAPP' then 'WhatsApp' when 'SMS' then 'SMS' else initcap(channel) end, ', ', lower(tone),
                     ', ', delivery,
                     case when link_opened_at is not null then ', link opened' else '' end),
              (select string_agg(i.invoice_number, ', ' order by i.id) from invoices i where i.id = any(invoice_ids)), null, id
         from reminder_messages where buyer_id = $1
       union all
       select ${ist("v.attempted_at")}, 'call', replace(coalesce(v.outcome, v.state), '_', ' '), i.invoice_number, null, v.id
         from voice_calls v join invoices i on i.id = v.invoice_id where i.buyer_id = $1 and v.attempted_at is not null
       union all
       select ${ist("w.created_at")}, 'whatsapp', replace(w.intent, '_', ' '), i.invoice_number, null, w.id
         from whatsapp_exchanges w join invoices i on i.id = w.invoice_id where w.buyer_id = $1
       union all
       select ${ist("r.owner_done_at")}, 'task', coalesce(r.owner_note, 'Done'), i.invoice_number, null, r.id
         from invoice_reminders r join invoices i on i.id = r.invoice_id where i.buyer_id = $1 and r.owner_done_at is not null
       union all
       select ${ist("p.made_at")}, 'promise', concat('To pay by ', to_char(p.promised_on, 'DD Mon YYYY')), i.invoice_number, null, p.id
         from invoice_promises p join invoices i on i.id = p.invoice_id where p.buyer_id = $1
       union all
       select ${ist("p.decided_at")}, 'promise_result', concat(p.status, ' (', to_char(p.promised_on, 'DD Mon YYYY'), ')'), i.invoice_number, null, p.id
         from invoice_promises p join invoices i on i.id = p.invoice_id where p.buyer_id = $1 and p.decided_at is not null
       union all
       select ${ist("a.requested_at")}, 'plan', concat(jsonb_array_length(a.schedule), ' installments, ', a.status), i.invoice_number, a.total_paise / 100.0, a.id
         from installment_plans a join invoices i on i.id = a.invoice_id where a.buyer_id = $1
       union all
       select ${ist("d.opened_at")}, 'dispute', d.reason, i.invoice_number, null, d.id
         from invoice_disputes d join invoices i on i.id = d.invoice_id where d.buyer_id = $1
       union all
       select ${ist("d.resolved_at")}, 'dispute_resolved', coalesce(d.response, ''), i.invoice_number, null, d.id
         from invoice_disputes d join invoices i on i.id = d.invoice_id where d.buyer_id = $1 and d.resolved_at is not null
       union all
       select ${ist("f.sent_at")}, 'proof', case f.state when 'waiting' then 'Waiting for your check' when 'verified' then 'Verified' else 'Not accepted' end,
              (select string_agg(i.invoice_number, ', ' order by i.id) from invoices i where i.id = any(f.invoice_ids)), f.amount_paise / 100.0, f.id
         from payment_proofs f where f.buyer_id = $1
     ) history order by stamp desc, id desc limit ${EVENTS_SHOWN + 1}`,
    [id],
  )).rows;

  return {
    buyer: profile,
    asOf: today,
    outstanding: matched.outstanding,
    overdue: Math.round(items.filter((i) => i.daysToDue < 0).reduce((s, i) => s + i.outstanding, 0) * 100) / 100,
    bills: items,
    credit: { score: credit.score, warnings: credit.warnings, limit: credit.limit === null ? null : credit.limit / 100 },
    promises: (await promiseHistory(db, sellerId, today, id)).get(id) ?? NO_PROMISES,
    events: events.slice(0, EVENTS_SHOWN).map((e) => ({ ...e, amount: e.amount === null ? null : Number(e.amount) })),
    moreEvents: events.length > EVENTS_SHOWN,
  };
}
export type BuyerProfile = Awaited<ReturnType<typeof getBuyerProfile>>;
