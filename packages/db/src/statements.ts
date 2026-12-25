/** M60: reads the bills and payments for statements. Every total comes from buildStatement, never from here. */
import { buildStatement, type PaidHow, type Statement, type StatementBill, type StatementMoney } from "@rinmukti/core";
import type { Db } from "./client";
import { NotFoundError, RuleError } from "./errors";

export interface BuyerStatement extends Statement {
  buyer: { code: string; name: string; city: string | null; gstin: string | null };
  /** For the business only: never on the buyer's copy. */
  notes: {
    laterBills: number; laterPaise: number;
    writtenOffBills: number; writtenOffPaise: number;
    undone: Array<{ on: string; paise: number; undoneOn: string; reason: string }>;
  };
}
export interface Statements {
  from: string;
  to: string;
  today: string;
  seller: { name: string; city: string; gstin: string | null };
  /** Made-up business: every copy says so. */
  demo: boolean;
  statements: BuyerStatement[];
}

/**
 * Statements of one buyer, or of every buyer with a bill or a payment.
 * ponytail: loads all bills and payments up to the end date; add a running balance per buyer if a business passes some 50,000 bills.
 */
export async function getStatements(db: Db, sellerId: number, from: string, to: string, today: string, buyerCode?: string): Promise<Statements> {
  if (from > to) throw new RuleError("The first date is after the last date.");
  if (to > today) throw new RuleError("Choose a last date up to today. A statement shows only what has happened.");
  return db.transaction(async (tx) => {
    // One moment for all the reads, or a payment arriving in between would make the bills and the money disagree.
    await tx.query("set transaction isolation level repeatable read read only");
    const seller = (await tx.query<{ name: string; city: string; gstin: string | null; demo: boolean }>(
      "select legal_name as name, city, trim(gstin) as gstin, coalesce(udyam_number like 'UDYAM-DEMO-%', false) as demo from sellers where id = $1", [sellerId])).rows[0]!;
    const buyers = (await tx.query<{ id: number; code: string; name: string; city: string | null; gstin: string | null }>(
      `select id::int, buyer_code as code, name, city, trim(gstin) as gstin from buyers
        where seller_id = $1 and ($2::text is null or buyer_code = $2) order by lower(name), buyer_code`, [sellerId, buyerCode?.toUpperCase() ?? null])).rows;
    if (buyerCode && !buyers.length) throw new NotFoundError("No such buyer");
    const only = buyerCode ? buyers[0]!.id : null;

    const bills = (await tx.query<StatementBill & { buyer: number; writtenOff: boolean }>(
      `select i.id::int, i.buyer_id::int as buyer, i.invoice_number as number, i.invoice_date::text as on, i.due_date::text as "dueOn",
              (i.amount * 100)::float8 as paise, i.status = 'written_off' as "writtenOff",
              greatest(0, (i.amount_paid - coalesce((select sum(p.amount) from invoice_payments p where p.invoice_id = i.id), 0)) * 100)::float8 as "undatedPaise",
              exists (select 1 from invoice_disputes d where d.invoice_id = i.id and (d.opened_at at time zone 'Asia/Kolkata')::date <= $3::date
                        and (d.resolved_at is null or (d.resolved_at at time zone 'Asia/Kolkata')::date > $3::date)) as disputed,
              (select p.promised_on::text from invoice_promises p where p.invoice_id = i.id and (p.made_at at time zone 'Asia/Kolkata')::date <= $3::date
                        and (p.decided_at is null or (p.decided_at at time zone 'Asia/Kolkata')::date > $3::date) order by p.id desc limit 1) as "promisedOn",
              case when $3::date = $4::date and i.status <> 'disputed' then i.expected_pay_date::text end as "expectedOn"
         from invoices i where i.seller_id = $1 and ($2::bigint is null or i.buyer_id = $2) order by i.invoice_date, i.id`,
      [sellerId, only, to, today])).rows;

    // A share belongs to the buyer of its bill. What a receipt did not use belongs to the buyer who paid.
    const money = (await tx.query<Omit<StatementMoney, "how"> & { how: PaidHow; buyer: number }>(
      `select * from (
         select i.buyer_id::int as buyer, p.id::int as id, p.paid_on::text as on, i.id::int as "billId", (p.amount * 100)::float8 as paise,
                case when g.id is not null then 'g' || g.id when o.id is not null then 'o' || o.id else 'p' || p.id end as receipt,
                case when g.provider = 'mock' then 'simulated' when p.source = 'gateway' then 'online' when p.source = 'books_import' then 'books' else p.source::text end as how,
                coalesce(g.receipt_no, o.reference) as reference
           from invoice_payments p join invoices i on i.id = p.invoice_id
           left join invoice_gateway_payments g on g.id = p.gateway_payment_id left join offline_payments o on o.id = p.offline_payment_id
          where i.seller_id = $1 and p.paid_on <= $3::date
         union all
         select g.buyer_id::int, 0, (g.paid_at at time zone 'Asia/Kolkata')::date::text, null, g.unallocated_paise::float8, 'g' || g.id,
                case when g.provider = 'mock' then 'simulated' else 'online' end, g.receipt_no
           from invoice_gateway_payments g join buyers b on b.id = g.buyer_id where b.seller_id = $1 and g.unallocated_paise > 0
         union all
         select o.buyer_id::int, 0, o.paid_on::text, null, o.unallocated_paise::float8, 'o' || o.id, o.method, o.reference
           from offline_payments o where o.seller_id = $1 and o.undone_at is null and o.unallocated_paise > 0
       ) x where ($2::bigint is null or buyer = $2) order by "on", receipt, id`,
      [sellerId, only, to])).rows;

    const undone = (await tx.query<{ buyer: number; on: string; paise: number; undoneOn: string; reason: string }>(
      `select buyer_id::int as buyer, paid_on::text as on, amount_paise::float8 as paise, (undone_at at time zone 'Asia/Kolkata')::date::text as "undoneOn", undo_reason as reason
         from offline_payments where seller_id = $1 and ($2::bigint is null or buyer_id = $2) and undone_at is not null and paid_on between $3::date and $4::date order by paid_on, id`,
      [sellerId, only, from, to])).rows;

    const group = <T extends { buyer: number }>(rows: T[]) => {
      const m = new Map<number, T[]>();
      for (const r of rows) (m.get(r.buyer) ?? m.set(r.buyer, []).get(r.buyer)!).push(r);
      return (id: number) => m.get(id) ?? [];
    };
    const [billsOf, moneyOf, undoneOf] = [group(bills), group(money), group(undone)];
    const paise = (xs: Array<{ paise: number }>) => xs.reduce((n, x) => n + x.paise, 0);
    return {
      from, to, today, seller: { name: seller.name, city: seller.city, gstin: seller.gstin }, demo: seller.demo,
      statements: buyers.flatMap(({ id, ...buyer }) => {
        const mine = billsOf(id);
        // A written-off bill leaves with the money already paid on it, as on Overview.
        const off = new Set(mine.filter((b) => b.writtenOff).map((b) => b.id));
        const kept = mine.filter((b) => !b.writtenOff);
        const paid = moneyOf(id).filter((m) => m.billId === null || !off.has(m.billId));
        if (!buyerCode && !mine.length && !paid.length) return [];
        const later = kept.filter((b) => b.on > to);
        const written = mine.filter((b) => b.writtenOff && b.on <= to);
        return [{
          buyer, ...buildStatement(kept, paid, from, to),
          notes: {
            laterBills: later.length, laterPaise: paise(later), writtenOffBills: written.length, writtenOffPaise: paise(written),
            undone: undoneOf(id).map(({ buyer: _, ...u }) => u),
          },
        }];
      }),
    };
  });
}
