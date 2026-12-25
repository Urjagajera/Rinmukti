import { creditProfile, type CreditFacts } from "@rinmukti/core";
import { appendAudit } from "./audit";
import type { Db } from "./client";
import { RuleError } from "./errors";
import { loadSellerSettings } from "./loadSettings";

export async function buyerCredit(db: Db, seller: number, today: string) {
  const rows = await db.query<CreditFacts & { code: string; name: string }>(
    `
   with bills as (
     select i.*, ((i.amount-i.amount_paid)*100)::bigint as balance
       from invoices i where i.seller_id=$1 and i.status not in ('paid','written_off')
   ), exposure as (
     select buyer_id, sum(balance) outstanding,
       sum(balance) filter(where due_date<$2::date) overdue,
       sum(balance) filter(where status='disputed') disputed,
       max($2::date-due_date) filter(where due_date<$2::date and status<>'disputed') oldest
       from bills group by buyer_id
   ), settled as (
     select buyer_id,invoice_number,amount,paid_on,greatest(0,paid_on-due_date) lateness,
       row_number() over(partition by buyer_id order by paid_on desc,id desc) as pos
       from invoices where seller_id=$1 and status='paid' and not disputed_in_past
         and paid_on > $2::date-180 and paid_on <= $2::date
   ), payments as (
     select buyer_id,jsonb_agg(jsonb_build_object('bill',invoice_number,'amount',(amount*100)::bigint,
        'lateness',lateness,'paid',paid_on::text) order by pos) history
       from settled where pos<=6 group by buyer_id
   ), misses as (
     select buyer_id,count(distinct promised_on)::int n from invoice_promises
       where seller_id=$1 and status='broken' and promised_on > $2::date-90 and promised_on <= $2::date
       group by buyer_id
   )
   select b.buyer_code code,b.name,b.credit_limit_paise::float8 "ownerLimit",
     coalesce(e.outstanding,0)::float8 outstanding,coalesce(e.overdue,0)::float8 overdue,
     coalesce(e.disputed,0)::float8 disputed,coalesce(e.oldest,0) "oldestDays",
     coalesce(m.n,0) "brokenDates",coalesce(p.history,'[]'::jsonb) history
   from buyers b left join exposure e on e.buyer_id=b.id left join payments p on p.buyer_id=b.id
   left join misses m on m.buyer_id=b.id where b.seller_id=$1 order by overdue desc,outstanding desc,b.buyer_code`,
    [seller, today],
  );
  const { credit } = await loadSellerSettings(db, seller);
  return rows.rows.map((row) => ({ code: row.code, name: row.name, ...creditProfile(row, credit) }));
}

export async function setCreditLimit(db: Db, seller: number, code: string, limit: number | null, now: Date, actor = "owner:" + seller) {
  if (limit !== null && (!Number.isSafeInteger(limit) || limit < 0 || limit > 99_999_999_999_999))
    throw new RuleError("Invalid credit limit.");
  return db.transaction(async (tx) => {
    const buyer = (
      await tx.query<{ id: number; previous: number | null }>(
        "select id::int,credit_limit_paise::float8 previous from buyers where seller_id=$1 and buyer_code=$2 for update",
        [seller, code],
      )
    ).rows[0];
    if (!buyer) throw new RuleError("Buyer unavailable.");
    if (buyer.previous === limit) return;
    await tx.query("update buyers set credit_limit_paise=$2,updated_at=$3 where id=$1", [buyer.id, limit, now]);
    await appendAudit(tx, {
      actor,
      action: "buyer.credit_limit",
      entityType: "buyer",
      entityId: buyer.id,
      payload: { previousPaise: buyer.previous, limitPaise: limit, currency: "INR" },
      at: now,
    });
  });
}
