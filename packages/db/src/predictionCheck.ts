/** M54: replays the seller's own past bills through the late-payment score (rules in core/predictionCheck.ts). Read-only. */
import { CHECK_DAYS, replayPredictions, summarisePredictions, type MissedPromise, type PastBill, type PastReminder } from "@rinmukti/core";
import type { Db } from "./client";
import { loadSellerSettings } from "./loadSettings";

const RECENT_SHOWN = 25;

export async function getPredictionCheck(db: Db, sellerId: number, today: string) {
  const settings = await loadSellerSettings(db, sellerId);
  const bills = (await db.query<Omit<PastBill, "payments"> & { payments: PastBill["payments"] | string }>(
    `select i.id::int, i.invoice_number as number, i.buyer_id::int as "buyerId", b.name as "buyerName", i.invoice_date::text as "invoiceDate",
            i.due_date::text as "dueDate", i.amount::float8 as amount, i.status::text as status, i.paid_on::text as "paidOn",
            i.disputed_in_past as "disputedInPast",
            coalesce((select jsonb_agg(jsonb_build_object('on', p.paid_on::text, 'amount', p.amount::float8) order by p.paid_on, p.id)
                        from invoice_payments p where p.invoice_id = i.id), '[]'::jsonb) as payments
       from invoices i join buyers b on b.id = i.buyer_id where i.seller_id = $1 order by i.due_date, i.id`,
    [sellerId],
  )).rows.map((b): PastBill => ({ ...b, payments: typeof b.payments === "string" ? JSON.parse(b.payments) : b.payments }));
  const reminders = (await db.query<Omit<PastReminder, "billIds"> & { billIds: Array<number | string> }>(
    `select buyer_id::int as "buyerId", sent_on::text as "sentOn", (link_opened_at at time zone 'Asia/Kolkata')::date::text as "openedOn",
            invoice_ids as "billIds" from reminder_messages where seller_id = $1 and delivery in ('simulated', 'submitted', 'delivered')`,
    [sellerId],
  )).rows.map((r): PastReminder => ({ ...r, billIds: r.billIds.map(Number) }));
  const missed = (await db.query<MissedPromise>(
    `select buyer_id::int as "buyerId", promised_on::text as "promisedOn" from invoice_promises where seller_id = $1 and status = 'broken'`,
    [sellerId],
  )).rows;
  const demo = (await db.query("select 1 from sellers where id = $1 and udyam_number like 'UDYAM-DEMO-%'", [sellerId])).rows.length > 0;

  const { latePay, collections } = settings;
  const { checked, left } = replayPredictions(bills, reminders, missed, { latePay, ignoredReminder: collections.ignoredReminder }, today);
  const minBills = collections.cashView.minComparable;
  return {
    today,
    demo,
    checkDays: CHECK_DAYS,
    graceDays: latePay.graceDays,
    /** Below this many bills a share means nothing, so the page shows only counts, or nothing at all. */
    minBills,
    enough: checked.length >= minBills,
    from: checked[0]?.dueDate ?? null,
    to: checked.at(-1)?.dueDate ?? null,
    summary: summarisePredictions(checked, latePay.graceDays),
    left,
    recent: checked.slice(-RECENT_SHOWN).reverse(),
  };
}
export type PredictionCheck = Awaited<ReturnType<typeof getPredictionCheck>>;
