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
 * Money in is only what was recorded from the books or confirmed by the gateway (M10).
 */
import type { Db } from "./client";
import { appendAudit } from "./audit";
import { hashPin, NotFoundError, RuleError, verifyPin } from "./field";
import { getReceivables, type ReceivablesSummary } from "./invoices";

export interface OwnerProfile {
  sellerId: number;
  code: string;
  legalName: string;
  ownerName: string | null;
  city: string;
  enterpriseSize: string;
  udyamRegistered: boolean;
  isTrader: boolean;
}

const PROFILE_SQL = `select id, code, legal_name, owner_name, city, enterprise_size::text as enterprise_size,
                            udyam_number is not null as udyam, is_trader, owner_pin_hash from sellers`;

type ProfileRow = {
  id: number; code: string; legal_name: string; owner_name: string | null; city: string; enterprise_size: string;
  udyam: boolean; is_trader: boolean; owner_pin_hash: string | null;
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
  const ok = verifyPin(pin, row?.owner_pin_hash ?? hashPin("not-a-real-pin"));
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
  summary: ReceivablesSummary;
  ageing: AgeingBucket[];
  /** Open money by the week it is expected, from each invoice's expected pay date. */
  expectedByWeek: Array<{ weekStart: string; amount: number }>;
  /** Open invoices past the MSMED s.15 date (only for invoices where MSMED applies). */
  pastStatutory: { invoices: number; amount: number };
  received: { last30Days: number; viaGateway30Days: number; payments30Days: number };
  reminders: { messages7Days: number; linkOpened7Days: number; paidWithin7Days: number; buyersOptedOut: number };
  openTasks: number;
}

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

const AGEING = [
  { bucket: "Not yet due", sql: "due_date >= $2::date" },
  { bucket: "1–15 days late", sql: "due_date between $2::date - 15 and $2::date - 1" },
  { bucket: "16–30 days late", sql: "due_date between $2::date - 30 and $2::date - 16" },
  { bucket: "31–60 days late", sql: "due_date between $2::date - 60 and $2::date - 31" },
  { bucket: "Over 60 days late", sql: "due_date < $2::date - 60" },
];

export async function getOwnerOverview(db: Db, sellerId: number, asOf: string): Promise<OwnerOverview> {
  const { summary } = await getReceivables(db, sellerId, asOf, { limit: 0 });
  const open = "seller_id = $1 and status not in ('paid', 'written_off')";

  const ageing = (await db.query<{ i: number; n: number; amount: string }>(
    `select b.i, count(x.id)::int as n, coalesce(sum(x.amount - x.amount_paid), 0)::text as amount
       from unnest($3::text[]) with ordinality as b(sql, i)
       left join lateral (
         select id, amount, amount_paid from invoices
          where ${open} and case b.i ${AGEING.map((a, k) => `when ${k + 1} then ${a.sql}`).join(" ")} end
       ) x on true
      group by b.i order by b.i`,
    [sellerId, asOf, AGEING.map((a) => a.bucket)],
  )).rows.map((r) => ({ bucket: AGEING[Number(r.i) - 1]!.bucket, invoices: r.n, amount: Number(r.amount) }));

  // Four weeks starting today; anything expected later (or with no estimate) is not shown here.
  const weeks = [0, 1, 2, 3].map((w) => addDays(asOf, w * 7));
  const byWeek = (await db.query<{ w: number; amount: string }>(
    `select floor((greatest(expected_pay_date, $2::date) - $2::date) / 7)::int as w,
            sum(amount - amount_paid)::text as amount
       from invoices where ${open} and expected_pay_date is not null and expected_pay_date < $2::date + 28
      group by 1`,
    [sellerId, asOf],
  )).rows;
  const expectedByWeek = weeks.map((weekStart, w) => ({
    weekStart,
    amount: Number(byWeek.find((r) => Number(r.w) === w)?.amount ?? 0),
  }));

  const stat = (await db.query<{ n: number; amount: string }>(
    `select count(*)::int as n, coalesce(sum(amount - amount_paid), 0)::text as amount
       from invoices where ${open} and msmed_applies and statutory_due_date < $2::date`,
    [sellerId, asOf],
  )).rows[0]!;

  const received = (await db.query<{ total: string; gateway: string; n: number }>(
    `select coalesce(sum(p.amount), 0)::text as total,
            coalesce(sum(p.amount) filter (where p.source = 'gateway'), 0)::text as gateway,
            count(*)::int as n
       from invoice_payments p join invoices i on i.id = p.invoice_id
      where i.seller_id = $1 and p.paid_on > $2::date - 30 and p.paid_on <= $2::date`,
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
      where m.seller_id = $1 and m.sent_on > $2::date - 7 and m.sent_on <= $2::date`,
    [sellerId, asOf],
  )).rows[0]!;
  const optedOut = (await db.query<{ n: number }>(
    "select count(*)::int as n from buyers where seller_id = $1 and opted_out_at is not null",
    [sellerId],
  )).rows[0]!.n;
  const tasks = (await db.query<{ n: number }>(
    `select count(*)::int as n from invoice_reminders r join invoices i on i.id = r.invoice_id
      where i.seller_id = $1 and r.status = 'owner_action' and r.owner_done_at is null
        and i.status not in ('paid', 'written_off')`,
    [sellerId],
  )).rows[0]!.n;

  return {
    asOf,
    summary,
    ageing,
    expectedByWeek,
    pastStatutory: { invoices: stat.n, amount: Number(stat.amount) },
    received: { last30Days: Number(received.total), viaGateway30Days: Number(received.gateway), payments30Days: received.n },
    reminders: { messages7Days: rem.sent, linkOpened7Days: rem.opened, paidWithin7Days: rem.paid, buyersOptedOut: optedOut },
    openTasks: tasks,
  };
}

// ---------------------------------------------------------------------------------------------

export interface OwnerBuyerRow {
  buyerCode: string;
  name: string;
  city: string;
  phone: string;
  language: string;
  openInvoices: number;
  outstanding: number;
  overdue: number;
  worstBand: "HIGH" | "MEDIUM" | "LOW" | null;
  oldestDueDate: string | null;
  whatsappOptIn: boolean;
  optedOut: boolean;
  lastMessageOn: string | null;
  paidLast90Days: number;
}

export async function getOwnerBuyers(db: Db, sellerId: number, asOf: string): Promise<OwnerBuyerRow[]> {
  const r = await db.query<{
    buyer_code: string; name: string; city: string; phone: string; preferred_language: string; n: number;
    outstanding: string; overdue: string; worst: number | null; oldest: string | null; whatsapp_opt_in: boolean;
    opted_out: boolean; last_msg: string | null; paid90: string;
  }>(
    `select b.buyer_code, b.name, b.city, b.phone, b.preferred_language, b.whatsapp_opt_in,
            b.opted_out_at is not null as opted_out,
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
    oldestDueDate: x.oldest,
    whatsappOptIn: x.whatsapp_opt_in,
    optedOut: x.opted_out,
    lastMessageOn: x.last_msg,
    paidLast90Days: Number(x.paid90),
  }));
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
  paidOn: string;
  invoiceNumber: string;
  buyerName: string;
  amount: number;
  source: "books_import" | "gateway";
  receiptNo: string | null;
  receiptToken: string | null;
}

export async function getOwnerPayments(db: Db, sellerId: number, limit = 50): Promise<OwnerPaymentRow[]> {
  const r = await db.query<{
    paid_on: string; invoice_number: string; name: string; amount: string; source: "books_import" | "gateway";
    receipt_no: string | null; receipt_token: string | null;
  }>(
    `select p.paid_on::text, i.invoice_number, b.name, p.amount::text, p.source::text as source,
            g.receipt_no, g.receipt_token
       from invoice_payments p
       join invoices i on i.id = p.invoice_id join buyers b on b.id = i.buyer_id
       left join invoice_gateway_payments g on g.id = p.gateway_payment_id
      where i.seller_id = $1
      order by p.paid_on desc, p.id desc limit $2`,
    [sellerId, limit],
  );
  return r.rows.map((x) => ({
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
}

export async function getOwnerMessages(db: Db, sellerId: number, limit = 30): Promise<OwnerMessageRow[]> {
  const r = await db.query<{
    sent_at: Date | string; name: string; channel: string; tone: string; language: string; n: number; body: string; opened: boolean;
  }>(
    `select m.sent_at, b.name, m.channel, m.tone, m.language, cardinality(m.invoice_ids) as n, m.body,
            m.link_opened_at is not null as opened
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
  }));
}
