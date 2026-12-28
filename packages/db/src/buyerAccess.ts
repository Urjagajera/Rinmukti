/**
 * M59: who may see a buyer's paid bills and past payments. The reminder link alone shows only what is owed now, because it
 * can be forwarded. The history also needs a code that the business gives the buyer, or that goes to the buyer's own email.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { istDate } from "@rinmukti/core";
import { randomCode } from "./accounts";
import { appendAudit } from "./audit";
import { BUYERS_PAGE } from "./buyerDetails";
import { buyerProofs, type BuyerProofView } from "./paymentProofs";
import type { Db } from "./client";
import { outreachHeld } from "./hold";
import { canEmail, emailsLeftToday, type EmailSender } from "./email";
import { NotFoundError } from "./errors";
import { lockTeam, type By } from "./members";

const BUSINESS_CODE_DAYS = 3;
const EMAIL_CODE_MINUTES = 10;
const EMAILS_PER_DAY = 3;
const MAX_TRIES = 5;
export const HISTORY_HOURS = 24;

/** Keyed with the server's secret and tied to the buyer, so a code never works for anyone else. */
export type AccessDigest = (buyerId: number, code: string) => string;
const sessionDigest = (session: string) => createHash("sha256").update(session).digest("hex");
const OPEN_CODE = "opened_at is null and ended_at is null and code_expires_at > $2 and tries < " + MAX_TRIES;

const byLink = async (db: Db, payToken: string, lock = false) =>
  /^[A-Za-z0-9_-]{8,64}$/.test(payToken)
    ? (await db.query<{ id: number; seller: number; email: string | null; name: string; replyTo: string | null }>(
        `select b.id::int, b.seller_id::int as seller, b.email, s.legal_name as name, s.reply_to_email as "replyTo"
           from buyers b join sellers s on s.id = b.seller_id where b.pay_token = $1 ${lock ? "for update of b" : ""}`, [payToken])).rows[0] ?? null
    : null;

/** A code for the business to give the buyer itself. It replaces an earlier one that was not used. */
export async function issueBuyerCode(db: Db, sellerId: number, buyerCode: string, digest: AccessDigest, by: By, at: Date) {
  const code = randomCode(2);
  const expiresAt = new Date(at.getTime() + BUSINESS_CODE_DAYS * 86_400_000);
  return db.transaction(async (tx) => {
    await lockTeam(tx, sellerId, by);
    const b = (await tx.query<{ id: number; token: string }>(
      `update buyers set pay_token = coalesce(pay_token, $3) where seller_id = $1 and buyer_code = $2 returning id::int, pay_token as token`,
      [sellerId, buyerCode, randomBytes(12).toString("base64url")])).rows[0];
    if (!b) throw new NotFoundError("No such buyer");
    await tx.query("update buyer_access set ended_at = $2 where buyer_id = $1 and sent_by = 'business' and opened_at is null and ended_at is null", [b.id, at]);
    await tx.query("insert into buyer_access (seller_id, buyer_id, code_digest, sent_by, created_by, created_at, code_expires_at) values ($1, $2, $3, 'business', $4, $5, $6)",
      [sellerId, b.id, digest(b.id, code), by.memberId, at, expiresAt]);
    await appendAudit(tx, { actor: by.actor, action: "buyer_access.code", entityType: "buyer", entityId: b.id, payload: { sentBy: "business" }, at });
    return { code, expiresAt, payToken: b.token };
  });
}

/**
 * Ends the codes a person made, and any history opened with them, when their own access changes: they still know the codes.
 * Without a person, everyone's in the business.
 */
export const endCodesMadeBy = (tx: Db, sellerId: number, memberId: number | null, at: Date) =>
  tx.query("update buyer_access set ended_at = $3 where seller_id = $1 and sent_by = 'business' and ended_at is null and ($2::bigint is null or created_by = $2)", [sellerId, memberId, at]);

/** Whether a code can go to the address the business has for this buyer. */
export async function canEmailCode(db: Db, payToken: string, sender: EmailSender | undefined) {
  const b = await byLink(db, payToken);
  return Boolean(b?.replyTo && !(await outreachHeld(db)) && (await canEmail(db, b.seller, b.email, sender)));
}

/** Sends a code to the buyer's address on file, never to one typed on the page. False when none was sent. */
export async function emailBuyerCode(db: Db, payToken: string, digest: AccessDigest, sender: EmailSender, at: Date): Promise<boolean> {
  if (await outreachHeld(db)) return false;
  const code = randomCode(2);
  const job = await db.transaction(async (tx) => {
    const b = await byLink(tx, payToken, true);
    if (!b?.replyTo || !(await canEmail(tx, b.seller, b.email, sender))) return null;
    // Takes the business's email lock, so these two counts hold until the row is saved.
    const left = await emailsLeftToday(tx, b.seller, istDate(at), sender);
    const n = (await tx.query<{ buyer: number; all: number }>(
      `select count(*) filter (where buyer_id = $2)::int as buyer, count(*)::int as all from buyer_access
        where seller_id = $1 and sent_by = 'email' and created_at > $3::timestamptz - interval '24 hours'`, [b.seller, b.id, at])).rows[0]!;
    if (n.buyer >= EMAILS_PER_DAY || n.all >= left) return null;
    const id = (await tx.query<{ id: number }>(
      "insert into buyer_access (seller_id, buyer_id, code_digest, sent_by, created_at, code_expires_at) values ($1, $2, $3, 'email', $4, $5) returning id::int",
      [b.seller, b.id, digest(b.id, code), at, new Date(at.getTime() + EMAIL_CODE_MINUTES * 60_000)])).rows[0]!.id;
    await appendAudit(tx, { actor: `buyer:${b.id}`, action: "buyer_access.code", entityType: "buyer", entityId: b.id, payload: { sentBy: "email" }, at });
    return { id, to: b.email!, name: b.name, replyTo: b.replyTo };
  });
  if (!job) return false;
  const sent = await sender.send({
    key: randomUUID(), to: job.to, fromName: job.name, replyTo: job.replyTo,
    subject: `Your code to see payments to ${job.name}`,
    text: `Your code is ${code}\n\nType it on the payment page of ${job.name} to see your past bills and payments. It works once, for ${EMAIL_CODE_MINUTES} minutes.\n\nIf you did not ask for this, ignore this email and do not share the code.`,
  }).catch(() => ({ status: "retry", maybeSent: true }) as const);
  if (sent.status === "accepted" || (sent.status === "retry" && sent.maybeSent)) return true;
  await db.query("update buyer_access set ended_at = $2 where id = $1", [job.id, at]);
  return false;
}

/** Swaps a code for access on this device. Null for any code that does not work, with no reason given. */
export async function openBuyerHistory(db: Db, payToken: string, code: string, digest: AccessDigest, at: Date): Promise<{ session: string; expiresAt: Date } | null> {
  return db.transaction(async (tx) => {
    const b = await byLink(tx, payToken, true);
    if (!b) return null;
    const session = randomBytes(32).toString("base64url");
    const expiresAt = new Date(at.getTime() + HISTORY_HOURS * 3_600_000);
    const ok = await tx.query(
      `update buyer_access set opened_at = $2, session_digest = $4, session_expires_at = $5 where buyer_id = $1 and code_digest = $3 and ${OPEN_CODE} returning id`,
      [b.id, at, digest(b.id, code), sessionDigest(session), expiresAt]);
    if (!ok.rows.length) {
      await tx.query(`update buyer_access set tries = tries + 1 where buyer_id = $1 and ${OPEN_CODE}`, [b.id, at]);
      return null;
    }
    await appendAudit(tx, { actor: `buyer:${b.id}`, action: "buyer_access.opened", entityType: "buyer", entityId: b.id, payload: {}, at });
    return { session, expiresAt };
  });
}

/** The buyer behind this link, when this device may see their history now. Another buyer's access never counts. */
export async function historyBuyer(db: Db, payToken: string, session: string | undefined, at: Date): Promise<number | null> {
  if (!session) return null;
  const b = await byLink(db, payToken);
  if (!b) return null;
  const r = await db.query("select 1 from buyer_access where buyer_id = $1 and session_digest = $2 and ended_at is null and session_expires_at > $3", [b.id, sessionDigest(session), at]);
  return r.rows.length ? b.id : null;
}

export async function closeBuyerHistory(db: Db, session: string, at: Date) {
  await db.query("update buyer_access set ended_at = $2 where session_digest = $1 and ended_at is null", [sessionDigest(session), at]);
}

export interface BuyerAccessRow { id: number; sentBy: "business" | "email"; createdAt: string; openedAt: string | null; until: string }

/** Codes still waiting and devices still open, for the business to end. */
export async function listBuyerAccess(db: Db, sellerId: number, buyerCode: string, at: Date): Promise<BuyerAccessRow[]> {
  return (await db.query<{ id: number; sentBy: "business" | "email"; createdAt: Date; openedAt: Date | null; until: Date }>(
    `select a.id::int, a.sent_by as "sentBy", a.created_at as "createdAt", a.opened_at as "openedAt", coalesce(a.session_expires_at, a.code_expires_at) as until
       from buyer_access a join buyers b on b.id = a.buyer_id
      where a.seller_id = $1 and b.buyer_code = $2 and a.ended_at is null and coalesce(a.session_expires_at, a.code_expires_at) > $3 and (a.opened_at is not null or a.tries < ${MAX_TRIES})
      order by a.id desc`, [sellerId, buyerCode, at])).rows
    .map((r) => ({ ...r, createdAt: new Date(r.createdAt).toISOString(), openedAt: r.openedAt && new Date(r.openedAt).toISOString(), until: new Date(r.until).toISOString() }));
}

export async function endBuyerAccess(db: Db, sellerId: number, buyerCode: string, id: number, actor: string, at: Date) {
  await db.transaction(async (tx) => {
    const r = (await tx.query<{ buyer: number }>(
      `update buyer_access a set ended_at = $4 from buyers b
        where b.id = a.buyer_id and a.seller_id = $1 and b.buyer_code = $2 and a.id = $3 and a.ended_at is null returning b.id::int as buyer`, [sellerId, buyerCode, id, at])).rows[0];
    if (!r) throw new NotFoundError("This access has already ended.");
    await appendAudit(tx, { actor, action: "buyer_access.ended", entityType: "buyer", entityId: r.buyer, payload: { id }, at });
  });
}

// ---------------------------------------------------------------------------------------------
// The history itself. Only facts the buyer already took part in: no scores, notes, bank descriptions or names of staff.
// ---------------------------------------------------------------------------------------------

const SHOWN = 100;
export interface BuyerPaymentView {
  how: "online" | "cash" | "bank" | "books";
  /** Of a payment the business recorded itself. */
  offlineId: number | null;
  receiptToken: string | null;
  paidOn: string;
  paise: number;
  /** Not used on any bill yet. */
  unusedPaise: number;
  reference: string | null;
  bills: Array<{ number: string; paise: number }>;
}
export interface BuyerHistory {
  language: string;
  sellerName: string;
  buyerName: string;
  bills: Array<{ number: string; invoiceDate: string; dueDate: string; paise: number; paidPaise: number; status: string; paidOn: string | null }>;
  payments: BuyerPaymentView[];
  /** The buyer's own record. No score: only what they can count themselves. */
  stats: { billsPaid: number; onTime: number; /** Average days from due date to payment; below zero is early. */ avgDays: number | null; paidPaise: number; owedPaise: number };
  details: Record<"name" | "contact" | "phone" | "email" | "gstin" | "city", string | null>;
  /** Details the buyer asked to change and the business has not answered yet. */
  asked: string[];
  proofs: BuyerProofView[];
  more: boolean;
}

export async function getBuyerHistory(db: Db, buyerId: number): Promise<BuyerHistory> {
  const who = (await db.query<{ sellerName: string; buyerName: string; language: string }>(
    `select s.legal_name as "sellerName", b.name as "buyerName", b.preferred_language as language from buyers b join sellers s on s.id = b.seller_id where b.id = $1`, [buyerId])).rows[0]!;
  // A written-off bill is the business's own decision, so it is left out.
  const bills = (await db.query<{ number: string; invoiceDate: string; dueDate: string; paise: string; paid: string; status: string; paidOn: string | null }>(
    `select invoice_number as number, invoice_date::text as "invoiceDate", due_date::text as "dueDate", (amount * 100)::bigint::text as paise,
            (amount_paid * 100)::bigint::text as paid, status::text, paid_on::text as "paidOn"
       from invoices where buyer_id = $1 and status <> 'written_off' order by invoice_date desc, id desc limit ${SHOWN + 1}`, [buyerId])).rows;
  const share = (column: string) => `coalesce((select json_agg(json_build_object('number', i.invoice_number, 'paise', (p.amount * 100)::bigint) order by i.due_date, i.id)
      from invoice_payments p join invoices i on i.id = p.invoice_id where p.${column}), '[]'::json) as bills`;
  const payments = (await db.query<Omit<BuyerPaymentView, "paise" | "unusedPaise"> & { paise: string; unused: string }>(
    `select * from (
       select 'online' as how, null::int as "offlineId", g.receipt_token as "receiptToken", (g.paid_at at time zone 'Asia/Kolkata')::date::text as "paidOn",
              g.amount_paise::text as paise, g.unallocated_paise::text as unused, g.receipt_no as reference, ${share("gateway_payment_id = g.id")}
         from invoice_gateway_payments g where g.buyer_id = $1
       union all
       select o.method, o.id::int, null, o.paid_on::text, o.amount_paise::text, o.unallocated_paise::text, o.reference, ${share("offline_payment_id = o.id")}
         from offline_payments o where o.buyer_id = $1 and o.undone_at is null
       union all
       select 'books', null, null, p.paid_on::text, (p.amount * 100)::bigint::text, '0', null, json_build_array(json_build_object('number', i.invoice_number, 'paise', (p.amount * 100)::bigint))
         from invoice_payments p join invoices i on i.id = p.invoice_id where i.buyer_id = $1 and p.gateway_payment_id is null and p.offline_payment_id is null
     ) x order by "paidOn" desc limit ${SHOWN + 1}`, [buyerId])).rows;
  const stats = (await db.query<{ billsPaid: number; onTime: number; avgDays: number | null; paid: string; owed: string }>(
    `select count(*) filter (where status = 'paid' and paid_on is not null)::int as "billsPaid", count(*) filter (where status = 'paid' and paid_on <= due_date)::int as "onTime",
            round(avg(paid_on - due_date) filter (where status = 'paid'))::int as "avgDays", (coalesce(sum(amount_paid), 0) * 100)::bigint::text as paid,
            (coalesce(sum(amount - amount_paid) filter (where status <> 'paid'), 0) * 100)::bigint::text as owed
       from invoices where buyer_id = $1 and status <> 'written_off'`, [buyerId])).rows[0]!;
  const details = (await db.query<BuyerHistory["details"]>("select name, contact_name as contact, phone, email, gstin, city from buyers where id = $1", [buyerId])).rows[0]!;
  const asked = (await db.query<{ field: string }>("select field from buyer_changes where buyer_id = $1 and waiting and source = $2 order by id", [buyerId, BUYERS_PAGE])).rows.map((r) => r.field);
  return {
    stats: { billsPaid: stats.billsPaid, onTime: stats.onTime, avgDays: stats.avgDays, paidPaise: Number(stats.paid), owedPaise: Number(stats.owed) },
    details, asked, proofs: await buyerProofs(db, buyerId, null),
    ...who, more: bills.length > SHOWN || payments.length > SHOWN,
    bills: bills.slice(0, SHOWN).map(({ paid, ...b }) => ({ ...b, paise: Number(b.paise), paidPaise: Number(paid) })),
    payments: payments.slice(0, SHOWN).map(({ unused, ...p }) => ({ ...p, paise: Number(p.paise), unusedPaise: Number(unused) })),
  };
}
