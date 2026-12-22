import type { Db } from "./client";
import { NotFoundError } from "./errors";

type Bill = {
  id: number;
  bill: string;
  buyer: string;
  code: string;
  seller: string;
  issued: string;
  due: string;
  accepted: string;
  status: string;
  total: string;
  paid: string;
  balance: string;
  estimate: string | null;
  late: number;
  missed: boolean;
};
type Event = { at: string; kind: string; detail: string };
type Proof = { id: number; kind: string; filename: string; digest: string; added: string };

export async function recoveryQueue(db: Db, seller: number) {
  return (
    await db.query<{ id: number; bill: string; buyer: string; due: string }>(
      `select i.id::int, i.invoice_number bill,b.name buyer,i.due_date::text due
 from invoices i join buyers b on b.id=i.buyer_id and b.seller_id=i.seller_id
 where i.seller_id=$1 and i.status not in ('paid','written_off') and i.amount>i.amount_paid
 order by i.due_date,i.id`,
      [seller],
    )
  ).rows;
}

// The owner preview and PDF share a single read model. Keep the ledger and balance in one snapshot.
export async function recoveryFile(db: Db, seller: number, id: number, today: string) {
  return db.transaction(async (tx) => {
    await tx.exec("set transaction isolation level repeatable read");
    const invoice = (
      await tx.query<Bill>(
        `select i.id::int,i.invoice_number bill,b.name buyer,b.buyer_code code,s.legal_name seller,
 i.invoice_date::text issued,i.acceptance_date::text accepted,i.due_date::text due,i.status,
 i.amount::text total,i.amount_paid::text paid,(i.amount-i.amount_paid)::text balance,
 case when i.status in ('open','part_paid') and i.expected_pay_date >= $3::date then i.expected_pay_date::text end estimate,
 greatest(0,$3::date-i.due_date) late,
 exists(select 1 from invoice_promises p where p.invoice_id=i.id and p.seller_id=i.seller_id and p.status='broken')
 or exists(select 1 from installment_plans a where a.invoice_id=i.id and a.missed_on is not null) as missed
 from invoices i join buyers b on b.id=i.buyer_id and b.seller_id=i.seller_id join sellers s on s.id=i.seller_id
 where i.seller_id=$1 and i.id=$2 and i.status not in ('paid','written_off') and i.amount>i.amount_paid`,
        [seller, id, today],
      )
    ).rows[0];
    if (!invoice) throw new NotFoundError("Unpaid invoice unavailable.");
    // Only the verified invoice ID is used for child records. Group reminders may include other bills.
    const events = (
      await tx.query<Event>(
        `
 select left(stamp,16) as "at",kind,detail from (
 select paid_on::text stamp,'Payment' kind,concat('INR ',amount,' · ',source,' · record #',id) detail
 from invoice_payments where invoice_id=$1
 union all select to_char(sent_at at time zone 'Asia/Kolkata','YYYY-MM-DD HH24:MI:SS.US'),'Reminder',
 concat(channel,' · ',tone,' · ',case when provider='mock' then 'simulated' else provider end,' · message #',id)
 from reminder_messages where seller_id=$2 and $1=any(invoice_ids)
 union all select to_char(attempted_at at time zone 'Asia/Kolkata','YYYY-MM-DD HH24:MI:SS.US'),'Simulated call',
 concat('Call #',id,' · ',coalesce(outcome,state)) from voice_calls where invoice_id=$1 and attempted_at is not null
 union all select to_char(created_at at time zone 'Asia/Kolkata','YYYY-MM-DD HH24:MI:SS.US'),'Simulated WhatsApp',
 concat('Exchange #',id,' · ',intent) from whatsapp_exchanges where invoice_id=$1 and seller_id=$2
 union all select to_char(owner_done_at at time zone 'Asia/Kolkata','YYYY-MM-DD HH24:MI:SS.US'),'Owner task',
 concat('Completed task #',id,' · ',tone) from invoice_reminders where invoice_id=$1 and owner_done_at is not null
 union all select to_char(made_at at time zone 'Asia/Kolkata','YYYY-MM-DD HH24:MI:SS.US'),'Promise',
 concat('#',id,' · due ',promised_on,' · ',status) from invoice_promises where invoice_id=$1 and seller_id=$2
 union all select to_char(decided_at at time zone 'Asia/Kolkata','YYYY-MM-DD HH24:MI:SS.US'),'Promise update',
 concat('#',id,' · ',status) from invoice_promises where invoice_id=$1 and seller_id=$2 and decided_at is not null
 union all select to_char(requested_at at time zone 'Asia/Kolkata','YYYY-MM-DD HH24:MI:SS.US'),'Installment plan',
 concat('#',id,' · ',status,' · ',(select string_agg(concat(step->>'date',' INR ',((step->>'paise')::numeric/100)::numeric(14,2)),', ' order by step->>'date') from jsonb_array_elements(schedule) step))
 from installment_plans where invoice_id=$1
 union all select missed_on::text,'Missed installment',concat('Plan #',id) from installment_plans where invoice_id=$1 and missed_on is not null
 union all select to_char(opened_at at time zone 'Asia/Kolkata','YYYY-MM-DD HH24:MI:SS.US'),'Dispute opened',concat('#',id,' · ',reason) from invoice_disputes where invoice_id=$1
 union all select to_char(resolved_at at time zone 'Asia/Kolkata','YYYY-MM-DD HH24:MI:SS.US'),'Dispute resolved',concat('#',id) from invoice_disputes where invoice_id=$1 and resolved_at is not null
 ) history order by stamp,kind,detail`,
        [id, seller],
      )
    ).rows;
    const proof = (
      await tx.query<Proof>(
        `select id::int,kind,filename,digest,to_char(added_at at time zone 'Asia/Kolkata','YYYY-MM-DD HH24:MI') added
 from delivery_evidence where invoice_id=$1 order by added_at,id`,
        [id],
      )
    ).rows;
    const advice =
      invoice.status === "disputed"
        ? "Keep collection on hold. Review the dispute and delivery records before following up."
        : invoice.status === "promise_to_pay"
          ? "Check the agreed dates and any partial payments before following up."
          : !invoice.late
            ? "The due date has not passed. Check the agreed terms before following up."
            : invoice.missed
              ? "Review the missed commitment and reconcile any recent receipts before discussing a revised schedule."
              : "Reconcile the balance against your books and check the contact history before following up.";
    return { invoice, today, events, proof, advice };
  });
}
export type RecoveryFile = Awaited<ReturnType<typeof recoveryFile>>;
