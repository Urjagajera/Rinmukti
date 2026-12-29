/**
 * M44: the owner's notifications and payment calendar, worked out from live records on every read.
 * Reading, marking as read and opening the calendar never contact a buyer or change a bill.
 *
 * Each bill appears once: a disputed bill as its dispute, a promised bill as its promise or its next installments,
 * any other unpaid bill on its due date.
 */
import { addDays } from "@rinmukti/core";
import { openReviews, type ReviewReason } from "./buyerReviews";
import type { Db } from "./client";
import { listPlans } from "./installments";

export type AgendaKind = "bill" | "promise" | "installment" | "call" | "callback" | "dispute" | "proof" | "review";

export interface AgendaItem {
  /** Names this event. A new due date, or the bill becoming late, is a new event and so unread again. */
  key: string;
  kind: AgendaKind;
  /** IST calendar date. */
  date: string;
  /** IST clock time, for calls. */
  time: string | null;
  invoiceId: number;
  invoiceNumber: string;
  buyerCode: string;
  buyerName: string;
  amount: number;
  /** M99, for a review: what to check. It has no bill or amount. */
  reason?: ReviewReason;
}

/** Notifications look this far ahead. */
const SOON_DAYS = 7;
/** A callback time that passed stays in the list this long. */
const CALLBACK_DAYS = 7;

/** Everything dated from..to (inclusive, IST). `from` null means however old. */
export async function getAgenda(db: Db, sellerId: number, today: string, from: string | null, to: string): Promise<AgendaItem[]> {
  const rows = (await db.query<AgendaItem & { amount: string | number }>(
    `with live as (
       select i.id, i.invoice_number, i.status::text as status, i.due_date, i.amount - i.amount_paid as owed, b.buyer_code, b.name
         from invoices i join buyers b on b.id = i.buyer_id
        where i.seller_id = $1 and i.status not in ('paid', 'written_off')
     ), items as (
       select 'bill:' || id || ':' || due_date || case when due_date < $2::date then ':late' else '' end as key, 'bill' as kind,
              due_date as day, null as time, id
         from live where status in ('open', 'part_paid')
       union all
       select 'promise:' || p.id, 'promise', p.promised_on, null, p.invoice_id
         from invoice_promises p join live on live.id = p.invoice_id
        where p.status = 'active' and live.status <> 'disputed'
          and not exists (select 1 from installment_plans a where a.promise_id = p.id and a.status = 'active')
       union all
       select 'call:' || v.id, 'call', (v.scheduled_at at time zone 'Asia/Kolkata')::date, to_char(v.scheduled_at at time zone 'Asia/Kolkata', 'HH24:MI'), v.invoice_id
         from voice_calls v join live on live.id = v.invoice_id where v.state = 'scheduled'
       union all
       select 'callback:' || v.id, 'callback', (v.callback_at at time zone 'Asia/Kolkata')::date, to_char(v.callback_at at time zone 'Asia/Kolkata', 'HH24:MI'), v.invoice_id
         from voice_calls v join live on live.id = v.invoice_id
        where v.callback_at is not null and (v.callback_at at time zone 'Asia/Kolkata')::date >= $2::date - ${CALLBACK_DAYS}
       union all
       select 'dispute:' || d.id, 'dispute', (d.opened_at at time zone 'Asia/Kolkata')::date, null, d.invoice_id
         from invoice_disputes d join live on live.id = d.invoice_id where d.resolved_at is null
       union all
       select 'proof:' || f.id, 'proof', (f.sent_at at time zone 'Asia/Kolkata')::date, null, f.invoice_ids[1]
         from payment_proofs f join live on live.id = f.invoice_ids[1] where f.state = 'waiting'
     )
     select items.key, items.kind, items.day::text as date, items.time, live.id::int as "invoiceId", live.invoice_number as "invoiceNumber",
            live.buyer_code as "buyerCode", live.name as "buyerName", live.owed::text as amount
       from items join live on live.id = items.id
      where ($3::date is null or items.day >= $3::date) and items.day <= $4::date`,
    [sellerId, today, from, to],
  )).rows.map((r) => ({ ...r, amount: Number(r.amount) }));

  const plans = (await listPlans(db, sellerId)).filter((p) => p.status === "active");
  if (plans.length) {
    const live = new Map((await db.query<{ id: number; code: string }>(
      `select i.id::int, b.buyer_code as code from invoices i join buyers b on b.id = i.buyer_id
        where i.seller_id = $1 and i.id = any($2::bigint[]) and i.status not in ('paid', 'written_off', 'disputed')`,
      [sellerId, plans.map((p) => p.invoice)],
    )).rows.map((r) => [r.id, r.code]));
    for (const p of plans) {
      const buyerCode = live.get(p.invoice);
      if (!buyerCode) continue;
      for (const s of p.schedule) {
        if (s.remaining <= 0 || s.date > to || (from && s.date < from)) continue;
        rows.push({
          key: `installment:${p.id}:${s.date}`, kind: "installment", date: s.date, time: null, invoiceId: p.invoice,
          invoiceNumber: p.bill, buyerCode, buyerName: p.name, amount: s.remaining / 100,
        });
      }
    }
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? "").localeCompare(b.time ?? "") || a.key.localeCompare(b.key));
}

/** Late, due soon and open matters, oldest first, with what the owner has already read. */
/** memberId 0 is the owner who registered. */
export async function getNotices(db: Db, sellerId: number, today: string, memberId = 0) {
  const items = await getAgenda(db, sellerId, today, null, addDays(today, SOON_DAYS));
  // What to check about a buyer is for owners. The role is read here, now, so the list, the count, the menu and phone alerts all agree.
  const owner = !memberId || (await db.query("select 1 from members where id = $1 and seller_id = $2 and role = 'OWNER' and removed_at is null", [memberId, sellerId])).rows.length > 0;
  if (owner) items.push(...(await openReviews(db, sellerId)).map((r) => ({
    key: `review:${r.id}`, kind: "review" as const, date: r.seenOn, time: null, invoiceId: 0, invoiceNumber: "", buyerCode: r.code, buyerName: r.name, amount: 0, reason: r.reason })));
  const read = new Set((await db.query<{ item_key: string }>(
    "select item_key from notice_reads where seller_id = $1 and item_key = any($2::text[]) and member_id = $3", [sellerId, items.map((i) => i.key), memberId],
  )).rows.map((r) => r.item_key));
  const all = items.map((i) => ({ ...i, read: read.has(i.key) }));
  return { today, items: all, unread: all.filter((i) => !i.read).length };
}
export type Notices = Awaited<ReturnType<typeof getNotices>>;

/** Only notifications this owner has now can be marked, so the table cannot fill with anything else. */
export async function markNotices(db: Db, sellerId: number, keys: string[], read: boolean, today: string, at: Date, memberId = 0): Promise<void> {
  const wanted = new Set(keys);
  const mine = (await getNotices(db, sellerId, today, memberId)).items.map((i) => i.key).filter((k) => wanted.has(k));
  if (!mine.length) return;
  if (read) {
    await db.query(
      "insert into notice_reads (seller_id, item_key, read_at, member_id) select $1, key, $3, $4 from unnest($2::text[]) as key on conflict do nothing",
      [sellerId, mine, at, memberId],
    );
  } else await db.query("delete from notice_reads where seller_id = $1 and item_key = any($2::text[]) and member_id = $3", [sellerId, mine, memberId]);
}
