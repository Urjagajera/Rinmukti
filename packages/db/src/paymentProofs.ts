/**
 * M86: a buyer who paid by bank transfer or cash sends proof of it.
 * - Sending changes no balance. Reminders and calls about those bills wait until the business answers.
 * - Verifying records the money the business sees in its own account (offlinePayments.ts) and signs the record.
 * - The signature covers the facts of the payment, so a record that was altered afterwards no longer checks out.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { bankReference, istDate } from "@rinmukti/core";
import { appendAudit } from "./audit";
import type { Db } from "./client";
import { NotFoundError, RuleError } from "./errors";
import { fileType } from "./disputes";
import { refreshCollections } from "./invoices";
import { lockBusiness } from "./lockBusiness";
import { alreadyCounted, post, type TypedPayment } from "./offlinePayments";
import type { PaymentGateway } from "./payments";

const PER_DAY = 10;
const DAY = 86_400_000;
/** Makes the signature of a text. The secret stays with the server. */
export type Sign = (text: string) => string;

export interface SentProof { bills: number[]; method: "cash" | "bank"; paise: number; paidOn: string; reference: string; file: Buffer }

/** Anyone with the buyer's link may send one: it shows nothing and changes no balance. */
export async function sendPaymentProof(db: Db, payToken: string, p: SentProof, at: Date): Promise<{ id: number }> {
  const today = istDate(at);
  const mime = fileType(p.file);
  if (!mime) throw new RuleError("Add a photo, screenshot or PDF of the payment (JPEG, PNG or PDF).");
  if (!Number.isSafeInteger(p.paise) || p.paise <= 0) throw new RuleError("Enter the amount you paid.");
  if (!/^\d{4}-\d\d-\d\d$/.test(p.paidOn) || !Number.isFinite(Date.parse(p.paidOn))) throw new RuleError("Choose the day you paid.");
  if (p.paidOn > today) throw new RuleError("The payment date is in the future.");
  const reference = p.method === "bank" ? bankReference(p.reference) : null;
  if (p.method === "bank" && !reference) throw new RuleError("Enter the reference (UTR) or cheque number of your payment.");
  const ids = [...new Set(p.bills)];
  if (!ids.length || ids.length > 50) throw new RuleError("Choose the bills you paid.");
  return db.transaction(async (tx) => {
    const b = (await tx.query<{ id: number; seller: number }>("select id::int, seller_id::int as seller from buyers where pay_token = $1 for update", [payToken])).rows[0];
    if (!b) throw new NotFoundError("No such buyer");
    const bills = (await tx.query("select 1 from invoices where buyer_id = $1 and id = any($2::bigint[]) and status not in ('paid', 'written_off')", [b.id, ids])).rows;
    if (bills.length !== ids.length) throw new RuleError("One of these bills is already settled. Reload the page.");
    const sent = (await tx.query<{ n: number; busy: boolean }>(
      `select count(*) filter (where sent_at > $2)::int as n, coalesce(bool_or(state = 'waiting' and invoice_ids && $3::bigint[]), false) as busy from payment_proofs where buyer_id = $1`,
      [b.id, new Date(at.getTime() - DAY), ids])).rows[0]!;
    if (sent.busy) throw new RuleError("A proof for one of these bills is already waiting to be checked.");
    if (sent.n >= PER_DAY) throw new RuleError("You have sent many proofs today. Try again tomorrow.");
    const digest = createHash("sha256").update(p.file).digest("hex");
    const id = (await tx.query<{ id: number }>(
      `insert into payment_proofs (seller_id, buyer_id, invoice_ids, method, amount_paise, paid_on, reference, mime, digest, content, sent_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) on conflict do nothing returning id::int`,
      [b.seller, b.id, ids, p.method, p.paise, p.paidOn, reference, mime, digest, p.file, at])).rows[0]?.id;
    if (!id) throw new RuleError("This file was already sent.");
    await appendAudit(tx, { actor: `buyer:${b.id}`, action: "payment_proof.sent", entityType: "payment_proof", entityId: id, payload: { amountPaise: p.paise, paidOn: p.paidOn, invoices: ids, digest }, at });
    return { id };
  });
}

const BILLS = "coalesce((select json_agg(json_build_object('id', i.id, 'number', i.invoice_number, 'owedPaise', case when i.status in ('paid', 'written_off') then 0 else ((i.amount - i.amount_paid) * 100)::bigint end) order by i.due_date, i.id) from invoices i where i.id = any(p.invoice_ids)), '[]'::json)";
type ProofState = "waiting" | "verified" | "refused";

export interface PaymentProof {
  id: number; buyerCode: string; buyerName: string; state: ProofState; method: "cash" | "bank"; paise: number; paidOn: string; reference: string | null;
  image: boolean; sentAt: string; answer: string | null; answeredAt: string | null;
  bills: Array<{ id: number; number: string; owedPaise: number }>;
  /** This money is already recorded, for example from the bank statement: verifying signs that payment. */
  recorded: boolean;
  signature: string | null;
}

const RECORDED = `(select o.id::int from offline_payments o where p.reference is not null and o.buyer_id = p.buyer_id and o.reference = p.reference
  and o.amount_paise = p.amount_paise and o.undone_at is null and not exists (select 1 from payment_proofs x where x.offline_payment_id = o.id) order by o.id limit 1)`;

/** Waiting ones first, oldest first, then the latest answers. */
export async function listPaymentProofs(db: Db, sellerId: number): Promise<PaymentProof[]> {
  return (await db.query<PaymentProof & { sentAt: Date; answeredAt: Date | null }>(
    `select p.id::int, b.buyer_code as "buyerCode", b.name as "buyerName", p.state, p.method, p.amount_paise::float8 as paise, p.paid_on::text as "paidOn", p.reference,
            p.mime <> 'application/pdf' as image, p.sent_at as "sentAt", p.answer, p.answered_at as "answeredAt", p.signature, ${BILLS} as bills,
            p.state = 'waiting' and ${RECORDED} is not null as recorded
       from payment_proofs p join buyers b on b.id = p.buyer_id where p.seller_id = $1
      order by p.state <> 'waiting', case when p.state = 'waiting' then p.id end, p.id desc limit 100`, [sellerId])).rows
    .map((r) => ({ ...r, sentAt: new Date(r.sentAt).toISOString(), answeredAt: r.answeredAt && new Date(r.answeredAt).toISOString() }));
}

export const countWaitingProofs = async (db: Db, sellerId: number) =>
  (await db.query<{ n: number }>("select count(*)::int as n from payment_proofs where seller_id = $1 and state = 'waiting'", [sellerId])).rows[0]!.n;

export async function readPaymentProof(db: Db, sellerId: number, id: number) {
  const f = (await db.query<{ mime: string; content: Uint8Array }>("select mime, content from payment_proofs where seller_id = $1 and id = $2", [sellerId, id])).rows[0];
  if (!f) throw new NotFoundError("Attachment not found.");
  return f;
}

interface Signed { id: number; seller: number; buyer: number; digest: string; at: Date; paise: string; paidOn: string; reference: string | null; payment: number; method: "cash" | "bank"; allocations: Array<{ number: string; paise: number }> }
/** Every fact the record shows, except the two names: a business may be renamed, so the page shows the current ones and the parties are signed by id. */
const textOf = (r: Signed) => JSON.stringify(["rinmukti payment 2", r.id, r.seller, r.buyer, r.payment, r.method, r.paise, r.paidOn, r.reference, r.allocations.map((a) => [a.number, a.paise]), r.digest, new Date(r.at).toISOString()]);
const SIGNED = `select p.id::int, p.seller_id::int as seller, p.buyer_id::int as buyer, p.digest, p.answered_at as at, o.id::int as payment, o.amount_paise::text as paise, o.paid_on::text as "paidOn", o.reference, o.method, o.allocations`;

const waiting = async (tx: Db, sellerId: number, id: number) => {
  const p = (await tx.query<{ buyer: number; code: string; bills: number[]; digest: string; recorded: number | null; state: ProofState }>(
    `select p.buyer_id::int as buyer, b.buyer_code as code, p.invoice_ids::int[] as bills, p.digest, p.state, ${RECORDED} as recorded
       from payment_proofs p join buyers b on b.id = p.buyer_id where p.id = $1 and p.seller_id = $2 for update of p`, [id, sellerId])).rows[0];
  if (!p) throw new NotFoundError("No such payment");
  if (p.state !== "waiting") throw new RuleError("This proof already has an answer.");
  return p;
};

/** The money is in the business's own account or hands: records it on the buyer's bills, oldest first, and signs it. */
export async function verifyPaymentProof(
  db: Db, gateway: PaymentGateway, sellerId: number, id: number, t: TypedPayment, sign: Sign, today: string, actor: string, at: Date,
): Promise<{ id: number } | { question: string }> {
  if (t.paidOn > today) throw new RuleError("The payment date is in the future.");
  const reference = t.method === "bank" ? bankReference(t.reference ?? "") : null;
  if (t.method === "bank" && !reference) throw new RuleError("Enter the reference (UTR) or cheque number from your bank account.");
  return db.transaction(async (tx) => {
    await lockBusiness(tx, sellerId);
    const p = await waiting(tx, sellerId, id);
    let payment = p.recorded;
    if (!payment) {
      const question = await alreadyCounted(tx, sellerId, p.code, p.bills, { ...t, reference });
      if (question) return { question };
      const open = (await tx.query<{ id: number; owed: number }>(
        `select id::int, ((amount - amount_paid) * 100)::float8 as owed from invoices where id = any($1::bigint[]) and status not in ('paid', 'written_off') order by due_date, id`, [p.bills])).rows;
      let left = t.paise;
      const allocations = open.flatMap((b) => { const paise = Math.min(left, b.owed); left -= paise; return paise > 0 ? [{ invoiceId: b.id, paise }] : []; });
      if (!allocations.length) throw new RuleError("These bills are already settled. Say so in your answer to the buyer.");
      payment = (await post(tx, { gateway, sellerId, actor, at }, { method: t.method, paise: t.paise, paidOn: t.paidOn, reference, details: null, onceKey: `proof:${id}`, allocations })).id;
      await refreshCollections(tx, sellerId, today, at);
    }
    // Read back, so the signature is over what is stored.
    const facts = (await tx.query<Signed>(`${SIGNED} from payment_proofs p, offline_payments o where p.id = $1 and o.id = $2`, [id, payment])).rows[0]!;
    await tx.query("update payment_proofs set state = 'verified', answered_by = $2, answered_at = $3, offline_payment_id = $4, signature = $5 where id = $1", [id, actor, at, payment, sign(textOf({ ...facts, at }))]);
    await appendAudit(tx, { actor, action: "payment_proof.verified", entityType: "payment_proof", entityId: id, payload: { amountPaise: Number(facts.paise), offlinePaymentId: payment }, at });
    return { id: payment };
  });
}

export async function refusePaymentProof(db: Db, sellerId: number, id: number, why: string, actor: string, at: Date) {
  const answer = why.trim();
  if (answer.length < 3 || answer.length > 300) throw new RuleError("Tell the buyer why in 3 to 300 characters.");
  await db.transaction(async (tx) => {
    await waiting(tx, sellerId, id);
    await tx.query("update payment_proofs set state = 'refused', answer = $2, answered_by = $3, answered_at = $4 where id = $1", [id, answer, actor, at]);
    await appendAudit(tx, { actor, action: "payment_proof.refused", entityType: "payment_proof", entityId: id, payload: { reason: answer }, at });
  });
}

export interface BuyerProofView { id: number; state: ProofState | "undone"; paise: number; paidOn: string; bills: string[]; answer: string | null; signature: string | null }

/** For the buyer. With `since`, only what was sent or answered after it: the link alone never shows older payments. */
export async function buyerProofs(db: Db, buyerId: number, since: Date | null): Promise<BuyerProofView[]> {
  return (await db.query<BuyerProofView>(
    `select p.id::int, case when o.undone_at is not null then 'undone' else p.state end as state, coalesce(o.amount_paise, p.amount_paise)::float8 as paise,
            coalesce(o.paid_on, p.paid_on)::text as "paidOn", p.answer, p.signature,
            coalesce((select json_agg(i.invoice_number order by i.due_date, i.id) from invoices i where i.id = any(p.invoice_ids)), '[]'::json) as bills
       from payment_proofs p left join offline_payments o on o.id = p.offline_payment_id
      where p.buyer_id = $1 and ($2::timestamptz is null or p.state = 'waiting' or coalesce(p.answered_at, p.sent_at) > $2) order by p.id desc limit 20`, [buyerId, since])).rows;
}

export interface SignedRecord {
  language: string; sellerName: string; buyerName: string; paise: number; paidOn: string; method: "cash" | "bank"; reference: string | null; signedAt: string;
  payment: number; bills: Array<{ number: string; paise: number }>; undone: boolean; /** False: a fact changed after it was signed. */ intact: boolean;
}

/** The record behind a signature, for whoever holds it, such as the buyer's accountant. */
export async function getSignedRecord(db: Db, signature: string, sign: Sign): Promise<SignedRecord | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(signature)) return null;
  const r = (await db.query<Signed & Omit<SignedRecord, "paise" | "signedAt" | "intact" | "bills">>(
    `${SIGNED}, o.undone_at is not null as undone, b.preferred_language as language, b.name as "buyerName", s.legal_name as "sellerName"
       from payment_proofs p join offline_payments o on o.id = p.offline_payment_id join buyers b on b.id = p.buyer_id join sellers s on s.id = p.seller_id where p.signature = $1`, [signature])).rows[0];
  if (!r) return null;
  const { language, sellerName, buyerName, paidOn, method, reference, payment, undone } = r;
  const bills = r.allocations.map(({ number, paise }) => ({ number, paise }));
  const now = Buffer.from(sign(textOf(r))), then = Buffer.from(signature);
  return { language, sellerName, buyerName, paidOn, method, reference, payment, bills, undone, paise: Number(r.paise), signedAt: new Date(r.at).toISOString(), intact: now.length === then.length && timingSafeEqual(now, then) };
}
