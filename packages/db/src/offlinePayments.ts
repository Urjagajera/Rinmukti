/**
 * M58: money that did not come through a payment link: cash, or a deposit seen in the bank account.
 * - Only a person who has the money, or a line of the bank's own statement, records it. A buyer saying they paid never does:
 *   they send proof (paymentProofs.ts) and a person checks it.
 * - One receipt can cover several bills of one buyer. What is left over stays visible on the receipt.
 * - Undoing removes the money from the bills and keeps the receipt with who undid it and why.
 * Locks go business, payment links, bills: links before bills, as when the gateway confirms a payment.
 */
import { createHash } from "node:crypto";
import {
  bankReference, formatInr, matchDeposits, parseBankStatement, type Allocation, type BankLine, type KnownPayment, type MatchBill,
} from "@rinmukti/core";
import { appendAudit } from "./audit";
import type { Db } from "./client";
import { NotFoundError, RuleError } from "./errors";
import { creditInvoice } from "./invoicePayments";
import { refreshCollections } from "./invoices";
import { lockBusiness } from "./lockBusiness";
import { lockOpenLinks, stopOpenLinks } from "./paymentLinks";
import type { PaymentGateway } from "./payments";

const rupees = (paise: number) => `₹${paise % 100 ? (paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 }) : formatInr(paise / 100)}`;
const squash = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

interface Receipt {
  method: "cash" | "bank";
  paise: number;
  paidOn: string;
  reference: string | null;
  details: string | null;
  onceKey: string;
  allocations: Allocation[];
}

interface Context { gateway: PaymentGateway; sellerId: number; actor: string; at: Date }

/** Saves one receipt. Every refusal comes before the first write, so a caller may go on with the next receipt. */
export async function post(tx: Db, ctx: Context, r: Receipt) {
  const ids = r.allocations.map((a) => a.invoiceId);
  const used = r.allocations.reduce((n, a) => n + a.paise, 0);
  if (!ids.length || new Set(ids).size !== ids.length || r.allocations.some((a) => !Number.isSafeInteger(a.paise) || a.paise <= 0)) {
    throw new RuleError("Choose each bill once, with an amount above zero.");
  }
  if (used > r.paise) throw new RuleError(`The bills add up to ${rupees(used)}, but only ${rupees(r.paise)} was received.`);
  await lockOpenLinks(tx, ctx.sellerId, ids, ctx.at);
  const bills = (await tx.query<{ id: number; number: string; buyer: number; status: string; owed: number }>(
    `select id::int, invoice_number as number, buyer_id::int as buyer, status::text as status, ((amount - amount_paid) * 100)::float8 as owed
       from invoices where seller_id = $1 and id = any($2::bigint[]) order by due_date, id for update`,
    [ctx.sellerId, ids],
  )).rows;
  if (bills.length !== ids.length) throw new NotFoundError("No such bill");
  if (new Set(bills.map((b) => b.buyer)).size > 1) throw new RuleError("One payment can only cover bills of the same buyer.");
  const parts = bills.map((b) => ({ ...b, paise: r.allocations.find((a) => a.invoiceId === b.id)!.paise }));
  for (const b of parts) {
    if (b.status === "paid" || b.status === "written_off") throw new RuleError(`Bill ${b.number} is already settled.`);
    if (b.paise > b.owed) throw new RuleError(`Bill ${b.number} has only ${rupees(b.owed)} left to pay.`);
  }
  // An open link would still charge the old balance.
  await stopOpenLinks(tx, ctx.gateway, ctx.sellerId, ids, ctx.at);

  const allocations = parts.map((b) => ({ invoiceId: b.id, number: b.number, paise: b.paise, settled: b.paise === b.owed }));
  const id = (await tx.query<{ id: number }>(
    `insert into offline_payments (seller_id, buyer_id, method, amount_paise, unallocated_paise, allocations, paid_on, reference, details,
       once_key, recorded_by, recorded_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) returning id::int`,
    [ctx.sellerId, parts[0]!.buyer, r.method, r.paise, r.paise - used, JSON.stringify(allocations), r.paidOn, r.reference, r.details,
     r.onceKey, ctx.actor, ctx.at],
  )).rows[0]!.id;
  for (const b of parts) {
    await creditInvoice(tx, { id: b.id, paise: b.paise, settled: b.paise === b.owed }, r.paidOn, { source: r.method, ref: `offline:${id}:${b.id}`, offlinePaymentId: id });
  }
  const settled = parts.filter((b) => b.paise === b.owed).map((b) => b.id);
  await tx.query("update voice_calls set state = 'cancelled', reason = 'Bill settled' where invoice_id = any($1::bigint[]) and state = 'scheduled'", [settled]);
  // Recorded late but paid in time: the date was kept after all.
  const kept = (await tx.query<{ id: number; invoice: number; on: string }>(
    `update invoice_promises set status = 'kept', decided_at = $3
      where status = 'broken' and promised_on >= $2::date
        and id in (select max(id) from invoice_promises where invoice_id = any($1::bigint[]) group by invoice_id)
      returning id::int, invoice_id::int as invoice, promised_on::text as on`,
    [settled, r.paidOn, ctx.at],
  )).rows;
  for (const p of kept) {
    await appendAudit(tx, { actor: "system:promises", action: "promise.kept", entityType: "invoice", entityId: p.invoice, payload: { promiseId: p.id, promisedOn: p.on, paidOn: r.paidOn }, at: ctx.at });
  }
  await appendAudit(tx, {
    actor: ctx.actor, action: "offline_payment.recorded", entityType: "offline_payment", entityId: id,
    payload: { method: r.method, amountPaise: r.paise, paidOn: r.paidOn, reference: r.reference, allocations, unallocatedPaise: r.paise - used }, at: ctx.at,
  });
  return { id, allocations };
}

/** Every payment in these dates, to notice the same money coming in twice. */
async function knownPayments(db: Db, sellerId: number, from: string, to: string): Promise<KnownPayment[]> {
  return (await db.query<KnownPayment>(
    `select b.buyer_code as "buyerCode", x.paise::float8 as paise, x.on::text as "paidOn", x.source, x.reference from (
       select buyer_id, amount_paise as paise, paid_on as on, method as source, reference from offline_payments
        where seller_id = $1 and undone_at is null
       union all
       select g.buyer_id, g.amount_paise, (g.paid_at at time zone 'Asia/Kolkata')::date, 'gateway', null
         from invoice_gateway_payments g join buyers gb on gb.id = g.buyer_id where gb.seller_id = $1
       union all
       select i.buyer_id, (p.amount * 100)::bigint, p.paid_on, 'books_import', null
         from invoice_payments p join invoices i on i.id = p.invoice_id where i.seller_id = $1 and p.source = 'books_import'
     ) x join buyers b on b.id = x.buyer_id
      where x.on between $2::date - 10 and $3::date + 10`,
    [sellerId, from, to],
  )).rows;
}

async function onlinePaymentIds(db: Db, sellerId: number): Promise<string[]> {
  return (await db.query<{ ref: string }>(
    "select g.provider_payment_id as ref from invoice_gateway_payments g join buyers b on b.id = g.buyer_id where b.seller_id = $1", [sellerId],
  )).rows.map((r) => squash(r.ref)).filter((r) => r.length >= 8);
}

export interface TypedPayment {
  method: "cash" | "bank";
  paise: number;
  paidOn: string;
  reference?: string;
  note?: string;
  /** The person was told it may be the same money as another payment, and says it is not. */
  separate?: boolean;
}

/** Why this may be money that is already counted, or null. An online payment is refused outright: it always is. */
export async function alreadyCounted(
  tx: Db, sellerId: number, buyerCode: string, bills: number[], p: { paise: number; paidOn: string; reference: string | null; separate?: boolean },
): Promise<string | null> {
  if (p.reference && (await onlinePaymentIds(tx, sellerId)).includes(p.reference)) throw new RuleError("This online payment is already recorded.");
  if (p.separate) return null;
  const twin = (await knownPayments(tx, sellerId, p.paidOn, p.paidOn)).find((k) => k.buyerCode === buyerCode && k.paise === p.paise);
  if (twin) return `This buyer already has a payment of ${rupees(p.paise)} dated ${twin.paidOn.split("-").reverse().join("-")}.`;
  if (p.reference && (await tx.query("select 1 from offline_payments where seller_id = $1 and reference = $2 and undone_at is null", [sellerId, p.reference])).rows.length) {
    return "A payment with this reference number is already recorded.";
  }
  const b = (await tx.query<{ date: string; undated: number }>(
    `select min(i.invoice_date)::text as date, coalesce(sum(${UNDATED}), 0)::float8 as undated from invoices i where i.seller_id = $1 and i.id = any($2::bigint[])`, [sellerId, bills])).rows[0]!;
  if (b.undated > 0) return `Your books already show ${rupees(b.undated)} received on this bill, without a date.`;
  return p.paidOn < b.date ? "This date is before the bill was made." : null;
}

/** One payment typed on a bill. Returns a question instead when it looks like money that is already counted. */
export async function recordPayment(
  db: Db, gateway: PaymentGateway, sellerId: number, invoiceId: number, p: TypedPayment, submission: string, today: string, actor: string, at: Date,
): Promise<{ id: number } | { question: string }> {
  if (p.paidOn > today) throw new RuleError("The payment date is in the future.");
  const reference = p.method === "bank" ? bankReference(p.reference ?? "") : null;
  if (p.method === "bank" && !reference) throw new RuleError("Enter the reference (UTR) or cheque number from your bank account.");
  const onceKey = `form:${submission}`;
  return db.transaction(async (tx) => {
    await lockBusiness(tx, sellerId);
    // Also when it was undone since: sending the same form again is never a new payment.
    const before = (await tx.query<{ id: number }>("select id::int from offline_payments where seller_id = $1 and once_key = $2", [sellerId, onceKey])).rows[0];
    if (before) return before;
    const bill = (await tx.query<{ code: string }>(
      `select b.buyer_code as code from invoices i join buyers b on b.id = i.buyer_id where i.id = $1 and i.seller_id = $2`, [invoiceId, sellerId],
    )).rows[0];
    if (!bill) throw new NotFoundError("No such bill");
    const question = await alreadyCounted(tx, sellerId, bill.code, [invoiceId], { ...p, reference });
    if (question) return { question };
    const saved = await post(tx, { gateway, sellerId, actor, at }, {
      method: p.method, paise: p.paise, paidOn: p.paidOn, reference, details: p.note?.trim() || null, onceKey, allocations: [{ invoiceId, paise: p.paise }],
    });
    await refreshCollections(tx, sellerId, today, at);
    return { id: saved.id };
  });
}

/** Received according to the books above the payments we have a date for, in paise. */
const UNDATED = `greatest(0, (i.amount_paid - coalesce((select sum(p.amount) from invoice_payments p where p.invoice_id = i.id), 0)) * 100)::float8`;

export interface StatementLine extends BankLine {
  key: string;
  state: "sure" | "check" | "done";
  reason: string;
  allocations: Allocation[];
}

const lineKey = (l: BankLine) =>
  `line:${createHash("sha256").update(JSON.stringify([l.date, l.paise, l.reference, l.details, l.repeat])).digest("hex")}`;
const MAX_LINES = 2_000;

function readStatement(sheets: Array<{ rows: string[][] }>, today: string) {
  for (const s of sheets) {
    const read = parseBankStatement(s.rows, today);
    if (!read) continue;
    if (read.lines.length > MAX_LINES) throw new RuleError(`This statement has more than ${MAX_LINES.toLocaleString("en-IN")} deposits. Download a shorter period.`);
    return read;
  }
  throw new RuleError("This does not look like a bank statement. It needs a heading row with the date, the description, and the deposit or credit amount.");
}

/** Lines that are already recorded, by key: an earlier upload, a transfer typed with the same reference, or an online payment. */
async function recordedLines(db: Db, sellerId: number, lines: Array<BankLine & { key: string }>) {
  const saved = (await db.query<{ key: string; reference: string | null; paise: number; undo: string | null }>(
    `select once_key as key, reference, amount_paise::float8 as paise, undo_reason as undo from offline_payments
      where seller_id = $1 and (once_key = any($2::text[]) or (once_key ~ '^(form|proof):' and reference = any($3::text[]))) order by id`,
    [sellerId, lines.map((l) => l.key), lines.flatMap((l) => l.reference ?? [])],
  )).rows;
  const online = await onlinePaymentIds(db, sellerId);
  const done = new Map<string, string>();
  const undone = new Map<string, string>();
  for (const l of lines) {
    const same = saved.filter((s) => s.key === l.key || (/^(form|proof):/.test(s.key) && s.reference === l.reference && s.paise === l.paise));
    const text = squash(`${l.details} ${l.reference ?? ""}`);
    if (same.some((s) => s.undo === null)) done.set(l.key, "Already recorded.");
    else if (online.some((id) => text.includes(id))) done.set(l.key, "Already recorded as an online payment.");
    else if (same.length) undone.set(l.key, same.at(-1)!.undo!);
  }
  return { done, undone };
}

/** Reads a statement and suggests a bill for each deposit. Saves nothing. */
export async function previewStatement(db: Db, sellerId: number, sheets: Array<{ rows: string[][] }>, today: string) {
  const read = readStatement(sheets, today);
  const lines = read.lines.map((l) => ({ ...l, key: lineKey(l) }));
  const { done, undone } = await recordedLines(db, sellerId, lines);
  const bills = (await db.query<MatchBill>(
    `select i.id::int, i.invoice_number as number, b.buyer_code as "buyerCode", b.name as "buyerName", i.invoice_date::text as "invoiceDate",
            i.due_date::text as "dueDate", case when i.status = 'paid' then 0 else ((i.amount - i.amount_paid) * 100)::float8 end as "owedPaise",
            case when i.status = 'paid' then 0 else ${UNDATED} end as "undatedPaise"
       from invoices i join buyers b on b.id = i.buyer_id where i.seller_id = $1 and i.status <> 'written_off' order by b.name, i.due_date, i.id`,
    [sellerId],
  )).rows;
  const fresh = lines.filter((l) => !done.has(l.key));
  const dates = fresh.map((l) => l.date).sort();
  const known = dates.length ? await knownPayments(db, sellerId, dates[0]!, dates.at(-1)!) : [];
  const suggested = matchDeposits(fresh, bills, known);
  return {
    problems: read.problems,
    withdrawals: read.withdrawals,
    lines: lines.map((l): StatementLine => {
      if (done.has(l.key)) return { ...l, state: "done", reason: done.get(l.key)!, allocations: [] };
      const s = suggested[fresh.indexOf(l)]!;
      const undo = undone.get(l.key);
      return { ...l, allocations: s.allocations, ...(undo ? { state: "check", reason: `This payment was undone before: ${undo}` } : { state: s.level, reason: s.reason }) };
    }),
    bills: bills.filter((b) => b.owedPaise > 0).map(({ id, number, buyerCode, buyerName, owedPaise, dueDate }) => ({ id, number, buyerCode, buyerName, owedPaise, dueDate })),
  };
}

/** Records the lines a person confirmed. Dates and amounts come from the file, never from the browser. */
export async function recordStatement(
  db: Db, gateway: PaymentGateway, sellerId: number, sheets: Array<{ rows: string[][] }>,
  chosen: Array<{ key: string; allocations: Allocation[] }>, today: string, actor: string, at: Date,
) {
  const lines = new Map(readStatement(sheets, today).lines.map((l) => [lineKey(l), l]));
  return db.transaction(async (tx) => {
    await lockBusiness(tx, sellerId);
    // All links first, for every line, so a payment being confirmed now cannot lock against this.
    await lockOpenLinks(tx, sellerId, chosen.flatMap((c) => c.allocations.map((a) => a.invoiceId)), at);
    const out = { recorded: 0, paise: 0, already: 0, failed: [] as Array<{ key: string; message: string }> };
    const picked = chosen.flatMap((c) => { const l = lines.get(c.key); return l ? [{ ...l, key: c.key }] : []; });
    const { done } = await recordedLines(tx, sellerId, picked);
    const seen = new Set<string>();
    for (const { key, allocations } of chosen) {
      const line = lines.get(key);
      if (!line) { out.failed.push({ key, message: "This line is not in the file." }); continue; }
      if (done.has(key) || seen.has(key)) { out.already++; continue; }
      seen.add(key);
      try {
        await post(tx, { gateway, sellerId, actor, at }, {
          method: "bank", paise: line.paise, paidOn: line.date, reference: line.reference, details: line.details || null, onceKey: key, allocations,
        });
        out.recorded++;
        out.paise += line.paise;
      } catch (e) {
        if (!(e instanceof RuleError || e instanceof NotFoundError)) throw e;
        out.failed.push({ key, message: e.message });
      }
    }
    if (out.recorded) await refreshCollections(tx, sellerId, today, at);
    return out;
  });
}

/** Takes a wrongly recorded or bounced payment off its bills. */
export async function undoPayment(db: Db, sellerId: number, id: number, why: string, today: string, actor: string, at: Date) {
  const reason = why.trim();
  if (reason.length < 3) throw new RuleError("Say why the payment is being undone (at least 3 characters).");
  return db.transaction(async (tx) => {
    await lockBusiness(tx, sellerId);
    const r = (await tx.query<{ undone: boolean; at: Date; paise: number }>(
      "select undone_at is not null as undone, recorded_at as at, amount_paise::float8 as paise from offline_payments where id = $1 and seller_id = $2 for update", [id, sellerId],
    )).rows[0];
    if (!r) throw new NotFoundError("No such payment");
    if (r.undone) throw new RuleError("This payment was already undone.");
    const bills = (await tx.query<{ id: number; paid: boolean }>(
      `select i.id::int, i.status = 'paid' as paid from invoices i
        where i.id in (select invoice_id from invoice_payments where offline_payment_id = $1) order by i.due_date, i.id for update`, [id],
    )).rows;
    // A date that counted as kept because of this money is open again; the refresh below decides it anew.
    const reopened = (await tx.query<{ id: number }>(
      `update invoice_promises set status = 'active', decided_at = null
        where status = 'kept' and decided_at >= $2
          and id in (select max(id) from invoice_promises where invoice_id = any($1::bigint[]) group by invoice_id) returning id::int`,
      [bills.filter((b) => b.paid).map((b) => b.id), r.at],
    )).rows.map((p) => p.id);
    await tx.query("update installment_plans set status = 'active' where status = 'completed' and promise_id = any($1::bigint[])", [reopened]);
    await tx.query(
      `update invoices i set amount_paid = i.amount_paid - p.amount, paid_on = null, updated_at = $2,
         status = case when i.status = 'written_off' then i.status
                       when exists (select 1 from invoice_disputes d where d.invoice_id = i.id and d.resolved_at is null) then 'disputed'::invoice_status
                       when exists (select 1 from invoice_promises x where x.invoice_id = i.id and x.status = 'active') then 'promise_to_pay'::invoice_status
                       when i.amount_paid > p.amount then 'part_paid'::invoice_status else 'open'::invoice_status end
         from invoice_payments p where p.offline_payment_id = $1 and p.invoice_id = i.id`,
      [id, at],
    );
    const removed = (await tx.query("delete from invoice_payments where offline_payment_id = $1 returning invoice_id::int as invoice, (amount * 100)::float8 as paise", [id])).rows;
    await tx.query("update offline_payments set undone_at = $2, undone_by = $3, undo_reason = $4 where id = $1", [id, at, actor, reason]);
    await appendAudit(tx, { actor, action: "offline_payment.undone", entityType: "offline_payment", entityId: id, payload: { reason, amountPaise: r.paise, removed }, at });
    await refreshCollections(tx, sellerId, today, at);
    return { ok: true };
  });
}

export interface BillPayment {
  paidOn: string;
  amount: number;
  source: "books_import" | "gateway" | "cash" | "bank";
  /** Set for cash and bank receipts, which can be undone. */
  receiptId: number | null;
  reference: string | null;
  details: string | null;
  /** The other bills the same receipt paid. */
  others: string[];
  unallocated: number;
  by: string | null;
  undone: { on: string; by: string; reason: string } | null;
}

/** Who did it, without the internal prefix. */
const person = (actor: string) => actor.replace(/^member:\d+ /, "").replace(/^owner:.*/, "Owner");

/** All money on one bill, with receipts that were undone. */
export async function getBillPayments(db: Db, sellerId: number, invoiceId: number): Promise<BillPayment[]> {
  const rows = (await db.query<{
    paidOn: string; amount: number; source: BillPayment["source"]; receiptId: number | null; reference: string | null; details: string | null;
    allocations: Array<{ invoiceId: number; number: string }> | null; unallocated: number; by: string | null; undoneOn: string | null; undoneBy: string | null; reason: string | null;
  }>(
    `select x.*, o.reference, o.details, o.allocations, coalesce(o.unallocated_paise, 0)::float8 / 100 as unallocated, o.recorded_by as by,
            (o.undone_at at time zone 'Asia/Kolkata')::date::text as "undoneOn", o.undone_by as "undoneBy", o.undo_reason as reason
       from (
         select p.paid_on::text as "paidOn", p.amount::float8 as amount, p.source::text as source, p.offline_payment_id::int as "receiptId", p.created_at
           from invoice_payments p join invoices i on i.id = p.invoice_id where p.invoice_id = $1 and i.seller_id = $2
         union all
         select u.paid_on::text, (a.value->>'paise')::float8 / 100, u.method, u.id::int, u.recorded_at
           from offline_payments u cross join lateral jsonb_array_elements(u.allocations) a
          where u.seller_id = $2 and u.undone_at is not null and (a.value->>'invoiceId')::bigint = $1
       ) x left join offline_payments o on o.id = x."receiptId"
      order by x."paidOn" desc, x.created_at desc`,
    [invoiceId, sellerId],
  )).rows;
  return rows.map((r) => ({
    paidOn: r.paidOn, amount: r.amount, source: r.source, receiptId: r.receiptId, reference: r.reference, details: r.details,
    others: (r.allocations ?? []).filter((a) => a.invoiceId !== invoiceId).map((a) => a.number),
    unallocated: r.unallocated, by: r.by && person(r.by),
    undone: r.undoneOn ? { on: r.undoneOn, by: person(r.undoneBy!), reason: r.reason! } : null,
  }));
}
