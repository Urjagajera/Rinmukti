/**
 * M11: what the MSME owner sees and does on the dashboard.
 *
 * - ownerLogin / setOwnerPin: the owner signs in with the seller code and a PIN.
 * - getOwnerOverview: cash position (outstanding, overdue, at risk, expected cash by week, DSO),
 *   ageing buckets, money received, and how the reminders are doing.
 * - getOwnerBuyers: what each buyer owes and the contact rules the owner can change.
 * - completeOwnerTask: closes an escalation step with a note (audited).
 * - getOwnerPayments / getOwnerMessages: recent money in and reminder messages out.
 *
 * Money in is only what was recorded from the books, confirmed by the gateway (M10), or recorded as cash or a bank deposit (M58).
 */
import type { Db } from "./client";
import { expectedTotal, loadCashBills } from "./cashBills";
import { dispatchVoice, type VoiceDialer } from "./voice";
import { appendAudit } from "./audit";
import { NotFoundError, RuleError } from "./errors";
import { hashPin, verifyPin } from "./pin";
import { addDays, istDate, normaliseInvoiceNumber } from "@rinmukti/core";
import { getReceivables, refreshCollections, type ReceivablesSummary } from "./invoices";
import type { EmailSender } from "./email";
import { dispatchReminders, type Outbox } from "./reminders";
import { loadSellerSettings } from "./loadSettings";
import { rulesApproved } from "./setup";

export interface OwnerProfile {
  sellerId: number;
  code: string;
  legalName: string;
  ownerName: string | null;
  city: string;
  enterpriseSize: string;
  udyamRegistered: boolean;
  isTrader: boolean;
  /** Goes up when the PIN is reset; a sign-in from before that is no longer valid. */
  sessionVersion: number;
  /** The role whose tour they have finished or skipped. */
  tourRole: string | null;
}

const PROFILE_SQL = `select id, code, legal_name, owner_name, city, enterprise_size::text as enterprise_size,
                            udyam_number is not null as udyam, is_trader, owner_pin_hash, session_version, owner_tour_role from sellers`;

type ProfileRow = {
  id: number; code: string; legal_name: string; owner_name: string | null; city: string; enterprise_size: string;
  udyam: boolean; is_trader: boolean; owner_pin_hash: string | null; session_version: number; owner_tour_role: string | null;
};

const toProfile = (r: ProfileRow): OwnerProfile => ({
  sellerId: Number(r.id),
  code: r.code,
  legalName: r.legal_name,
  ownerName: r.owner_name,
  city: r.city,
  enterpriseSize: r.enterprise_size,
  udyamRegistered: r.udyam,
  isTrader: r.is_trader,
  sessionVersion: r.session_version,
  tourRole: r.owner_tour_role,
});

export async function setOwnerPin(db: Db, sellerId: number, pin: string, ownerName?: string): Promise<void> {
  if (!/^\d{4,8}$/.test(pin)) throw new RuleError("PIN must be 4 to 8 digits");
  await db.query("update sellers set owner_pin_hash = $2, owner_name = coalesce($3, owner_name) where id = $1", [
    sellerId,
    hashPin(pin),
    ownerName ?? null,
  ]);
}

/** Same work whether or not the code exists, so the answer time does not reveal valid codes. */
export async function ownerLogin(db: Db, code: string, pin: string): Promise<OwnerProfile | null> {
  const r = await db.query<ProfileRow>(`${PROFILE_SQL} where code = $1`, [code.trim().toUpperCase()]);
  const row = r.rows[0];
  const ok = verifyPin(pin, row?.owner_pin_hash ?? null);
  return row && ok ? toProfile(row) : null;
}

export async function getOwner(db: Db, sellerId: number): Promise<OwnerProfile | null> {
  const r = await db.query<ProfileRow>(`${PROFILE_SQL} where id = $1 and owner_pin_hash is not null`, [sellerId]);
  return r.rows[0] ? toProfile(r.rows[0]) : null;
}

// ---------------------------------------------------------------------------------------------

export interface AgeingBucket {
  bucket: string;
  invoices: number;
  amount: number;
}

export interface OwnerOverview {
  asOf: string;
  /** False for a new business with nothing in it yet. */
  hasBills: boolean;
  /** False until the owner approves the rules in setup. No reminder goes out before that. */
  rulesApproved: boolean;
  summary: ReceivablesSummary;
  ageing: AgeingBucket[];
  /** Bills not yet late, by the week the money is expected. Late bills are only in the ageing buckets, so no bill counts twice. */
  expectedByWeek: Array<{ weekStart: string; amount: number }>;
  /** Open invoices past the MSMED s.15 date (only for invoices where MSMED applies). */
  pastStatutory: { invoices: number; amount: number };
  /** previous30Days is the 30 days before last30Days; null when the books have no payment that old to compare with. */
  received: { last30Days: number; previous30Days: number | null; viaGateway30Days: number; payments30Days: number };
  reminders: { messages7Days: number; linkOpened7Days: number; paidWithin7Days: number; buyersOptedOut: number };
  openDisputes: number;
  openTasks: number;
  /** Promised payment dates: still ahead, and how the ones decided in the last 30 days went (per invoice). */
  promises: { invoices: number; amount: number; kept30Days: number; broken30Days: number };
  /** The last file that was read in, not counting the same file sent again. */
  lastImport: { on: string; created: number; updated: number } | null;
}

/** Ageing buckets from the seller's bucket ends, e.g. [15, 30, 60] -> not yet due, 1-15, 16-30, 31-60, over 60. */
export function ageingBuckets(ends: number[]): Array<{ bucket: string; lo: number; hi: number }> {
  const out = [{ bucket: "Not yet due", lo: -1_000_000, hi: 0 }];
  let lo = 1;
  for (const end of ends) {
    out.push({ bucket: `${lo}–${end} days late`, lo, hi: end });
    lo = end + 1;
  }
  out.push({ bucket: `Over ${lo - 1} days late`, lo, hi: 1_000_000 });
  return out;
}

export async function getOwnerOverview(db: Db, sellerId: number, asOf: string): Promise<OwnerOverview> {
  const forecastBills = await loadCashBills(db, sellerId, asOf);
  const { summary } = await getReceivables(db, sellerId, asOf, { limit: 0 }, forecastBills);
  const { cashView } = (await loadSellerSettings(db, sellerId)).collections;
  const open = "seller_id = $1 and status not in ('paid', 'written_off')";

  const buckets = ageingBuckets(cashView.ageingBucketDays);
  const ageing = (await db.query<{ i: number; n: number; amount: string }>(
    `select b.i, count(x.id)::int as n, coalesce(sum(x.amount - x.amount_paid), 0)::text as amount
       from unnest($3::int[], $4::int[]) with ordinality as b(lo, hi, i)
       left join lateral (
         select id, amount, amount_paid from invoices
          where ${open} and ($2::date - due_date) between b.lo and b.hi
       ) x on true
      group by b.i order by b.i`,
    [sellerId, asOf, buckets.map((x) => x.lo), buckets.map((x) => x.hi)],
  )).rows.map((r) => ({ bucket: buckets[Number(r.i) - 1]!.bucket, invoices: r.n, amount: Number(r.amount) }));

  // weeksAhead weeks starting today; anything expected later (or with no estimate) is not shown here.
  const weeks = Array.from({ length: cashView.weeksAhead }, (_, w) => addDays(asOf, w * 7));
  // TodayLine already shows overdue invoices on its left, even when promised for a future date.
  const coming = forecastBills.filter(b => b.dueDate >= asOf);
  const expectedByWeek = weeks.map(weekStart => ({
    weekStart,
    amount: expectedTotal(coming, asOf, weekStart, addDays(weekStart, 6)),
  }));

  const stat = (await db.query<{ n: number; amount: string }>(
    `select count(*)::int as n, coalesce(sum(amount - amount_paid), 0)::text as amount
       from invoices where ${open} and msmed_applies and statutory_due_date < $2::date`,
    [sellerId, asOf],
  )).rows[0]!;

  const received = (await db.query<{ total: string; previous: string | null; gateway: string; n: number }>(
    `select coalesce(sum(p.amount) filter (where p.paid_on > $2::date - 30), 0)::text as total,
            case when min(p.paid_on) <= $2::date - 30 then
              coalesce(sum(p.amount) filter (where p.paid_on > $2::date - 60 and p.paid_on <= $2::date - 30), 0) end::text as previous,
            coalesce(sum(p.amount) filter (where p.source = 'gateway' and p.paid_on > $2::date - 30), 0)::text as gateway,
            count(*) filter (where p.paid_on > $2::date - 30)::int as n
       from invoice_payments p join invoices i on i.id = p.invoice_id
      where i.seller_id = $1 and p.paid_on <= $2::date`,
    [sellerId, asOf],
  )).rows[0]!;

  // A message counts as "paid within 7 days" if one of its invoices got money in the 7 days after it went out.
  const rem = (await db.query<{ sent: number; opened: number; paid: number }>(
    `select count(*)::int as sent,
            count(*) filter (where m.link_opened_at is not null)::int as opened,
            count(*) filter (where exists (
              select 1 from invoice_payments p
               where p.invoice_id = any(m.invoice_ids) and p.paid_on between m.sent_on and m.sent_on + 7))::int as paid
       from reminder_messages m
      where m.seller_id = $1 and m.sent_on > $2::date - 7 and m.sent_on <= $2::date
        and m.delivery not in ('failed', 'cancelled', 'bounced')`,
    [sellerId, asOf],
  )).rows[0]!;
  const optedOut = (await db.query<{ n: number }>(
    "select count(*)::int as n from buyers where seller_id = $1 and opted_out_at is not null",
    [sellerId],
  )).rows[0]!.n;
  const tasks = (await db.query<{ n: number }>(
    `select count(*)::int as n from invoice_reminders r join invoices i on i.id = r.invoice_id
      where i.seller_id = $1 and r.status = 'owner_action' and r.owner_done_at is null
        and i.status not in ('paid', 'written_off', 'promise_to_pay', 'disputed')`,
    [sellerId],
  )).rows[0]!.n;

  const pr = (await db.query<{ n: number; amount: string; kept: number; broken: number }>(
    `select count(*) filter (where p.status = 'active')::int as n,
            coalesce(sum(i.amount - i.amount_paid) filter (where p.status = 'active'), 0)::text as amount,
            count(*) filter (where p.status = 'kept' and p.promised_on > $2::date - 30)::int as kept,
            count(*) filter (where p.status = 'broken' and p.promised_on > $2::date - 30)::int as broken
       from invoice_promises p join invoices i on i.id = p.invoice_id where p.seller_id = $1`,
    [sellerId, asOf],
  )).rows[0]!;

  return {
    asOf,
    rulesApproved: await rulesApproved(db, sellerId),
    hasBills: (await db.query("select 1 from invoices where seller_id = $1 limit 1", [sellerId])).rows.length > 0,
    summary,
    ageing,
    expectedByWeek,
    pastStatutory: { invoices: stat.n, amount: Number(stat.amount) },
    received: { last30Days: Number(received.total), previous30Days: received.previous === null ? null : Number(received.previous), viaGateway30Days: Number(received.gateway), payments30Days: received.n },
    reminders: { messages7Days: rem.sent, linkOpened7Days: rem.opened, paidWithin7Days: rem.paid, buyersOptedOut: optedOut },
    openDisputes: (await db.query<{ n: number }>(
      "select count(*)::int n from invoice_disputes d join invoices i on i.id=d.invoice_id where i.seller_id=$1 and d.resolved_at is null",
      [sellerId],
    )).rows[0]!.n,
    openTasks: tasks,
    promises: { invoices: pr.n, amount: Number(pr.amount), kept30Days: pr.kept, broken30Days: pr.broken },
    lastImport: (await db.query<{ on: string; created: number; updated: number }>(
      `select (loaded_at at time zone 'Asia/Kolkata')::date::text as on, invoices_created as created, invoices_updated as updated
         from invoice_intake_batches where seller_id = $1 and duplicate_of_batch_id is null order by id desc limit 1`, [sellerId])).rows[0] ?? null,
  };
}

// ---------------------------------------------------------------------------------------------

export interface OwnerBuyerRow {
  buyerCode: string;
  name: string;
  city: string | null;
  phone: string | null;
  language: string;
  openInvoices: number;
  outstanding: number;
  overdue: number;
  worstBand: "HIGH" | "MEDIUM" | "LOW" | null;
  /** Nothing paid yet. */
  newBuyer: boolean;
  oldestDueDate: string | null;
  whatsappOptIn: boolean;
  optedOut: boolean;
  lastMessageOn: string | null;
  paidLast90Days: number;
}

export async function getOwnerBuyers(db: Db, sellerId: number, asOf: string): Promise<OwnerBuyerRow[]> {
  const r = await db.query<{
    buyer_code: string; name: string; city: string | null; phone: string | null; preferred_language: string; n: number;
    outstanding: string; overdue: string; worst: number | null; oldest: string | null; whatsapp_opt_in: boolean;
    opted_out: boolean; last_msg: string | null; paid90: string; new_buyer: boolean;
  }>(
    `select b.buyer_code, b.name, b.city, b.phone, b.preferred_language, b.whatsapp_opt_in,
            b.opted_out_at is not null as opted_out,
            not exists (select 1 from invoices h where h.buyer_id = b.id and h.status = 'paid') as new_buyer,
            count(i.id)::int as n,
            coalesce(sum(i.amount - i.amount_paid), 0)::text as outstanding,
            coalesce(sum(i.amount - i.amount_paid) filter (where i.due_date < $2::date), 0)::text as overdue,
            min(case i.late_band when 'HIGH' then 0 when 'MEDIUM' then 1 when 'LOW' then 2 end) as worst,
            min(i.due_date)::text as oldest,
            (select max(m.sent_on)::text from reminder_messages m where m.buyer_id = b.id) as last_msg,
            (select coalesce(sum(p.amount), 0)::text from invoice_payments p join invoices pi on pi.id = p.invoice_id
              where pi.buyer_id = b.id and p.paid_on > $2::date - 90 and p.paid_on <= $2::date) as paid90
       from buyers b
       left join invoices i on i.buyer_id = b.id and i.status not in ('paid', 'written_off')
      where b.seller_id = $1
      group by b.id
      order by coalesce(sum(i.amount - i.amount_paid) filter (where i.due_date < $2::date), 0) desc,
               coalesce(sum(i.amount - i.amount_paid), 0) desc, b.buyer_code`,
    [sellerId, asOf],
  );
  const bands = ["HIGH", "MEDIUM", "LOW"] as const;
  return r.rows.map((x) => ({
    buyerCode: x.buyer_code,
    name: x.name,
    city: x.city,
    phone: x.phone,
    language: x.preferred_language,
    openInvoices: x.n,
    outstanding: Number(x.outstanding),
    overdue: Number(x.overdue),
    worstBand: x.worst === null ? null : bands[Number(x.worst)]!,
    newBuyer: x.new_buyer,
    oldestDueDate: x.oldest,
    whatsappOptIn: x.whatsapp_opt_in,
    optedOut: x.opted_out,
    lastMessageOn: x.last_msg,
    paidLast90Days: Number(x.paid90),
  }));
}

// ---------------------------------------------------------------------------------------------

export interface OwnerSearch {
  buyers: Array<{ buyerCode: string; name: string; city: string | null; outstanding: number }>;
  bills: Array<{ invoiceNumber: string; buyerCode: string; buyerName: string; status: string; outstanding: number }>;
}

/** Buyers by name or code and bills (paid ones too) by number, best match first. Only this seller's records. */
export async function searchOwner(db: Db, sellerId: number, text: string, limit = 6): Promise<OwnerSearch> {
  const q = text.trim().toLowerCase();
  if (q.length < 2) return { buyers: [], bills: [] };
  const buyers = await db.query<{ buyer_code: string; name: string; city: string | null; outstanding: string }>(
    `select b.buyer_code, b.name, b.city, coalesce(sum(i.amount - i.amount_paid), 0)::text as outstanding
       from buyers b left join invoices i on i.buyer_id = b.id and i.status not in ('paid', 'written_off')
      where b.seller_id = $1 and (strpos(lower(b.name), $2) > 0 or strpos(lower(b.buyer_code), $2) > 0)
      group by b.id
      order by (lower(b.buyer_code) = $2) desc, (strpos(lower(b.name), $2) = 1) desc, b.name, b.buyer_code limit $3`,
    [sellerId, q, limit],
  );
  const bills = await db.query<{ invoice_number: string; buyer_code: string; name: string; status: string; outstanding: string }>(
    `select i.invoice_number, b.buyer_code, b.name, i.status::text as status, (i.amount - i.amount_paid)::text as outstanding
       from invoices i join buyers b on b.id = i.buyer_id
      where i.seller_id = $1 and strpos(i.invoice_number, nullif($2, '')) > 0
      order by (i.invoice_number = $2) desc, (i.status in ('paid', 'written_off')), i.invoice_date desc, i.id desc limit $3`,
    [sellerId, normaliseInvoiceNumber(q), limit],
  );
  return {
    buyers: buyers.rows.map((b) => ({ buyerCode: b.buyer_code, name: b.name, city: b.city, outstanding: Number(b.outstanding) })),
    bills: bills.rows.map((b) => ({
      invoiceNumber: b.invoice_number, buyerCode: b.buyer_code, buyerName: b.name, status: b.status, outstanding: Number(b.outstanding),
    })),
  };
}

// ---------------------------------------------------------------------------------------------

export async function completeOwnerTask(
  db: Db,
  sellerId: number,
  reminderId: number,
  note: string,
  actor: string,
  at = new Date(),
): Promise<void> {
  const text = note.trim();
  if (text.length < 3) throw new RuleError("Write what you did (at least 3 characters)");
  await db.transaction(async (tx) => {
    const r = await tx.query<{ id: number; owner_done_at: Date | null; invoice_number: string }>(
      `select r.id, r.owner_done_at, i.invoice_number from invoice_reminders r join invoices i on i.id = r.invoice_id
        where r.id = $1 and i.seller_id = $2 and r.status = 'owner_action' for update of r`,
      [reminderId, sellerId],
    );
    const row = r.rows[0];
    if (!row) throw new NotFoundError("No such task");
    if (row.owner_done_at) throw new RuleError("This task is already done");
    await tx.query("update invoice_reminders set owner_done_at = $2, owner_note = $3 where id = $1", [reminderId, at, text]);
    await appendAudit(tx, {
      actor,
      action: "owner_task.done",
      entityType: "invoice_reminder",
      entityId: reminderId,
      payload: { invoiceNumber: row.invoice_number, note: text },
      at,
    });
  });
}

export interface OwnerPaymentRow {
  invoiceId: number;
  paidOn: string;
  invoiceNumber: string;
  buyerName: string;
  amount: number;
  source: "books_import" | "gateway" | "cash" | "bank";
  receiptNo: string | null;
  receiptToken: string | null;
}

export async function getOwnerPayments(db: Db, sellerId: number, limit = 50): Promise<OwnerPaymentRow[]> {
  const r = await db.query<{
    invoice_id: number; paid_on: string; invoice_number: string; name: string; amount: string; source: "books_import" | "gateway" | "cash" | "bank";
    receipt_no: string | null; receipt_token: string | null;
  }>(
    `select i.id::int as invoice_id, p.paid_on::text, i.invoice_number, b.name, p.amount::text, p.source::text as source,
            g.receipt_no, g.receipt_token
       from invoice_payments p
       join invoices i on i.id = p.invoice_id join buyers b on b.id = i.buyer_id
       left join invoice_gateway_payments g on g.id = p.gateway_payment_id
      where i.seller_id = $1
      order by p.paid_on desc, p.id desc limit $2`,
    [sellerId, limit],
  );
  return r.rows.map((x) => ({
    invoiceId: x.invoice_id,
    paidOn: x.paid_on,
    invoiceNumber: x.invoice_number,
    buyerName: x.name,
    amount: Number(x.amount),
    source: x.source,
    receiptNo: x.receipt_no,
    receiptToken: x.receipt_token,
  }));
}

export interface OwnerMessageRow {
  sentAt: string;
  buyerName: string;
  channel: string;
  tone: string;
  language: string;
  invoices: number;
  body: string;
  linkOpened: boolean;
  /** simulated, or what is known about a real email. */
  delivery: string;
  deliveryNote: string | null;
  deliveryAt: string | null;
  nextAttemptAt: string | null;
}

export async function getOwnerMessages(db: Db, sellerId: number, limit = 30): Promise<OwnerMessageRow[]> {
  const r = await db.query<{
    sent_at: Date | string; name: string; channel: string; tone: string; language: string; n: number; body: string; opened: boolean;
    delivery: string; delivery_note: string | null; delivery_at: Date | null; next_attempt_at: Date | null;
  }>(
    `select m.sent_at, b.name, m.channel, m.tone, m.language, cardinality(m.invoice_ids) as n, m.body,
            m.link_opened_at is not null as opened, m.delivery, m.delivery_note, m.delivery_at, m.next_attempt_at
       from reminder_messages m join buyers b on b.id = m.buyer_id
      where m.seller_id = $1 order by m.sent_at desc, m.id desc limit $2`,
    [sellerId, limit],
  );
  return r.rows.map((x) => ({
    sentAt: new Date(x.sent_at).toISOString(),
    buyerName: x.name,
    channel: x.channel,
    tone: x.tone,
    language: x.language,
    invoices: Number(x.n),
    body: x.body,
    linkOpened: x.opened,
    delivery: x.delivery,
    deliveryNote: x.delivery_note,
    deliveryAt: x.delivery_at && new Date(x.delivery_at).toISOString(),
    nextAttemptAt: x.next_attempt_at && new Date(x.next_attempt_at).toISOString(),
  }));
}

// ---------------------------------------------------------------------------------------------
// Cash cycle: is the seller getting paid faster? (Build to Lead brief: "shorten the cash cycle")

export interface PaidPeriod {
  invoicesPaid: number;
  /** From the bill date to the day it was settled. */
  avgDaysToPay: number | null;
  avgDaysLate: number | null;
  paidOnTimeShare: number | null;
}

export interface CashCycle {
  /** DSO at each month end (and today): what was owed then ÷ sales in the dsoPeriodDays before × dsoPeriodDays. */
  dsoByMonth: Array<{ asOf: string; dso: number; outstanding: number }>;
  /** First reminder that was really sent; null before that. In the demo business simulated ones count, and the page says so. */
  remindersStartedOn: string | null;
  /** Days since then. Sooner than minDays, only quick payers have had time to pay, which would look like an improvement. */
  daysSinceStart: number;
  minDays: number;
  /** Average days paid after the due date (early counts as 0), before vs since reminders started. */
  before: PaidPeriod;
  since: PaidPeriod;
  /** Bills already late today. Only paid bills are averaged, so these are not in the figures above. */
  stillLate: number;
  /** Paid through the reminder link since reminders started. */
  viaReminderLink: { payments: number; amount: number };
  /** "since" needs this many paid invoices before the comparison means anything. */
  minComparable: number;
  /** The seller settings these figures used, so the page can say what they mean. */
  dsoPeriodDays: number;
  beforeWindowDays: number;
  graceDays: number;
}

function monthEnds(asOf: string, n: number): string[] {
  const out: string[] = [];
  const [y, m] = asOf.split("-").map(Number) as [number, number];
  for (let k = n; k >= 1; k--) {
    // Day 0 of month (m - k + 1) = last day of month (m - k).
    out.push(new Date(Date.UTC(y, m - k, 0)).toISOString().slice(0, 10));
  }
  out.push(asOf);
  return out;
}

const MIN_COMPARE_DAYS = 30;

export async function getCashCycle(db: Db, sellerId: number, asOf: string): Promise<CashCycle> {
  const settings = await loadSellerSettings(db, sellerId);
  const { trendMonths, dsoPeriodDays, beforeWindowDays, minComparable } = settings.collections.cashView;
  const graceDays = settings.latePay.graceDays;
  const dsoByMonth: CashCycle["dsoByMonth"] = [];
  for (const d of monthEnds(asOf, trendMonths)) {
    // What was owed at the end of day d: invoiced by then, minus every payment recorded on or before d.
    // Part payments from the books come without a date (amount_paid above the dated payments): they
    // count as paid from the invoice date, so today's figure matches the overview.
    const r = (await db.query<{ outstanding: string; sales90: string }>(
      `select coalesce(sum(i.amount
                 - coalesce((select sum(p.amount) from invoice_payments p where p.invoice_id = i.id and p.paid_on <= $2::date), 0)
                 - greatest(i.amount_paid - coalesce((select sum(p.amount) from invoice_payments p where p.invoice_id = i.id), 0), 0))
                       filter (where i.status <> 'written_off'), 0)::text as outstanding,
              coalesce(sum(i.amount) filter (where i.invoice_date > $2::date - $3::int), 0)::text as sales90
         from invoices i where i.seller_id = $1 and i.invoice_date <= $2::date`,
      [sellerId, d, dsoPeriodDays],
    )).rows[0]!;
    const sales = Number(r.sales90);
    const outstanding = Math.max(0, Number(r.outstanding));
    dsoByMonth.push({ asOf: d, outstanding, dso: sales > 0 ? Math.round((outstanding / sales) * dsoPeriodDays * 10) / 10 : 0 });
  }

  const start = (await db.query<{ d: string | null }>(
    `select min(m.sent_on)::text as d from reminder_messages m join sellers s on s.id = m.seller_id
      where s.id = $1 and (m.delivery in ('submitted', 'delivered') or (m.delivery = 'simulated' and s.udyam_number like 'UDYAM-DEMO-%'))`,
    [sellerId],
  )).rows[0]!.d;

  const period = async (from: string | null, to: string | null): Promise<PaidPeriod> => {
    const r = (await db.query<{ n: number; avg: string | null; days: string | null; on_time: number }>(
      `select count(*)::int as n, avg(greatest(paid_on - due_date, 0))::text as avg, avg(paid_on - invoice_date)::text as days,
              count(*) filter (where paid_on <= due_date + $4::int)::int as on_time
         from invoices
        where seller_id = $1 and status = 'paid'
          and ($2::date is null or paid_on >= $2::date) and ($3::date is null or paid_on < $3::date)`,
      [sellerId, from, to, graceDays],
    )).rows[0]!;
    return {
      invoicesPaid: r.n,
      avgDaysToPay: r.days === null ? null : Math.round(Number(r.days) * 10) / 10,
      avgDaysLate: r.avg === null ? null : Math.round(Number(r.avg) * 10) / 10,
      paidOnTimeShare: r.n ? r.on_time / r.n : null,
    };
  };

  // Before: the beforeWindowDays before the first reminder (or the last ones, if none went out yet).
  const beforeTo = start ?? addDays(asOf, 1);
  const before = await period(addDays(beforeTo, -beforeWindowDays), beforeTo);
  const since: PaidPeriod = start ? await period(start, null) : { invoicesPaid: 0, avgDaysToPay: null, avgDaysLate: null, paidOnTimeShare: null };
  const stillLate = (await db.query<{ n: number }>(
    "select count(*)::int as n from invoices where seller_id = $1 and status not in ('paid', 'written_off') and due_date < $2::date - $3::int", [sellerId, asOf, graceDays])).rows[0]!.n;

  const link = (await db.query<{ n: number; amount: string }>(
    `select count(*)::int as n, coalesce(sum(amount_paise), 0)::text as amount
       from invoice_gateway_payments g join buyers b on b.id = g.buyer_id
      where b.seller_id = $1 and ($2::date is null or g.paid_at >= ($2::date::timestamp at time zone 'Asia/Kolkata'))`,
    [sellerId, start],
  )).rows[0]!;

  return {
    dsoByMonth,
    remindersStartedOn: start,
    daysSinceStart: start ? Math.round((Date.parse(asOf) - Date.parse(start)) / 86_400_000) : 0,
    minDays: MIN_COMPARE_DAYS,
    before,
    since,
    stillLate,
    viaReminderLink: { payments: link.n, amount: Number(link.amount) / 100 },
    minComparable,
    dsoPeriodDays,
    beforeWindowDays,
    graceDays,
  };
}

// ---------------------------------------------------------------------------------------------
// Reminder runs: on demand from the dashboard, and on a schedule in the API server.

export interface ReminderRunSummary {
  messagesSent: number;
  emails: { sent: number; waiting: number; failed: number };
  setupNeeded: boolean;
  invoicesCovered: number;
  ownerTasks: number;
  waiting: number;
  /** Buyers who could not be messaged because no phone number is saved. */
  waitingForPhone: number;
  nextAllowedAt: string | null;
  blocked: number;
}

/** Fresh scores, then every due step through the contact rules. Messages go to the given outbox. */
export async function runRemindersFor(db: Db, sellerId: number, at: Date, outbox: Outbox, baseUrl: string, dialer?: VoiceDialer, email?: EmailSender): Promise<ReminderRunSummary> {
  const settled = await db.transaction((tx) => refreshCollections(tx, sellerId, istDate(at), at));
  await dispatchVoice(db, sellerId, at, dialer);
  const r = await dispatchReminders(db, sellerId, at, outbox, { baseUrl, email });
  return {
    messagesSent: r.messagesSent,
    emails: r.emails,
    setupNeeded: r.setupNeeded ?? false,
    invoicesCovered: r.invoicesCovered,
    ownerTasks: settled.ownerTasks + r.ownerTasks,
    waiting: r.deferred.length,
    waitingForPhone: r.waitingForPhone,
    nextAllowedAt: r.deferred.map((d) => d.nextAllowedAt).filter((x): x is string => !!x).sort()[0] ?? null,
    blocked: r.blocked.length,
  };
}

/** Every seller whose owner has signed up (has a PIN). */
export async function runScheduledReminders(db: Db, at: Date, outbox: Outbox, baseUrl: string,
  dialer?: VoiceDialer, hooks?: { beforeSeller: () => Promise<void>; onFailure: () => void }, email?: EmailSender) {
  const sellers = await db.query<{ id: number; code: string }>("select id, code from sellers where owner_pin_hash is not null order by id");
  const out: Array<{ code: string } & ReminderRunSummary> = [];
  for (const s of sellers.rows) {
    await hooks?.beforeSeller();
    try {
      out.push({ code: s.code, ...(await runRemindersFor(db, Number(s.id), at, outbox, baseUrl, dialer, email)) });
    } catch (error) {
      if (!hooks) throw error;
      hooks.onFailure();
    }
  }
  return out;
}
