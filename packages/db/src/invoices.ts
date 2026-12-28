/**
 * M8: MSME invoice collections - sellers, invoice intake, late-payment scoring, receivables queue.
 */
import { RuleError } from "./errors";
import { createHash } from "node:crypto";
import {
  normaliseInvoiceNumber,
  addDays, type OpenBill,
  dso,
  LATE_PAY_RULE_VERSION,
  parseInvoiceCsv,
  scoreLatePayment,
  statutoryTerms,
  type EnterpriseSize,
  type ImportRow,
  type LatePayInput,
  type PaidInvoice,
  type Reason,
  type RejectedRow,
  type RiskBand,
} from "@rinmukti/core";
import type { Db } from "./client";
import { expectedTotal, loadCashBills } from "./cashBills";
import { appendAudit } from "./audit";
import { settleCommitments } from "./promises";
import { batches } from "./batches";
import { planInvoiceReminders } from "./reminders";
import { lockBusiness } from "./lockBusiness";
import { loadSellerSettings } from "./loadSettings";

export interface SellerInput {
  code: string;
  legalName: string;
  udyamNumber: string | null;
  enterpriseSize: EnterpriseSize;
  isTrader: boolean;
  city: string;
  state: string;
  gstin?: string | null;
}

/** Creates the seller, or updates it when the code already exists. Returns its id. */
export async function upsertSeller(db: Db, s: SellerInput): Promise<number> {
  const r = await db.query<{ id: number }>(
    `insert into sellers (code, legal_name, gstin, udyam_number, enterprise_size, is_trader, city, state)
     values ($1, $2, $3, $4, $5, $6, $7, $8)
     on conflict (code) do update set legal_name = excluded.legal_name, gstin = excluded.gstin,
       udyam_number = excluded.udyam_number, enterprise_size = excluded.enterprise_size,
       is_trader = excluded.is_trader, city = excluded.city, state = excluded.state
     returning id`,
    [s.code.toUpperCase(), s.legalName, s.gstin ?? null, s.udyamNumber, s.enterpriseSize, s.isTrader, s.city, s.state],
  );
  return Number(r.rows[0]!.id);
}

export async function sellerIdByCode(db: Db, code: string): Promise<number | null> {
  const r = await db.query<{ id: number }>("select id from sellers where code = $1", [code.toUpperCase()]);
  return r.rows[0] ? Number(r.rows[0].id) : null;
}

export interface InvoiceIntakeResult {
  batchId: number;
  totalRows: number;
  invoicesCreated: number;
  invoicesUpdated: number;
  skipped: Array<{ rowNumber: number; invoiceNumber: string; reason: string }>;
  rejected: RejectedRow[];
  duplicateOfBatchId: number | null;
  scored: number;
}

/**
 * Loads a seller's sales register. Guarantees:
 * - one invoice per (seller, invoice number); re-uploads update, never duplicate;
 * - invalid rows and in-file repeats are rejected with a reason and stored for review;
 * - an invoice already paid or written off in Rinmukti is never changed by intake;
 * - amount paid never goes down (a confirmed payment is not undone by an older export);
 * - settled history (paid_on) is recorded once as a books_import payment;
 * - every open invoice of the seller is rescored in the same transaction;
 * - the whole file applies in one transaction.
 */
export async function ingestInvoiceCsv(
  db: Db,
  sellerId: number,
  fileName: string,
  csvText: string,
  asOf: string,
): Promise<InvoiceIntakeResult> {
  const sha256 = createHash("sha256").update(csvText).digest("hex");
  return ingestParsed(db, sellerId, { name: fileName, sha256 }, parseInvoiceCsv(csvText), asOf);
}

type SavableRow = ImportRow & { buyer_code: string };

/** Saves rows already read and checked; the guarantees listed on ingestInvoiceCsv live here. */
export async function ingestParsed(
  db: Db,
  sellerId: number,
  file: { name: string; sha256: string; createOnly?: boolean },
  parsed: { rows: SavableRow[]; rejected: RejectedRow[]; totalRows: number },
  asOf: string,
  actor = "system:invoice-intake",
): Promise<InvoiceIntakeResult> {
  const fileName = file.name;
  const sha = file.sha256;
  return db.transaction(async (tx) => {
    await lockBusiness(tx, sellerId); // also lets parallel submissions of one scan see the first batch
    const prev = await tx.query<{ id: number }>(
      "select id from invoice_intake_batches where seller_id = $1 and file_sha256 = $2 order by id limit 1",
      [sellerId, sha],
    );
    const duplicateOfBatchId = prev.rows[0] ? Number(prev.rows[0].id) : null;

    if (file.createOnly && (duplicateOfBatchId || parsed.rows.length !== 1 || parsed.rejected.length))
      throw new RuleError("Check the scan. This document may have already been imported.");
    let created = 0;
    let updated = 0;
    const skipped: InvoiceIntakeResult["skipped"] = [];
    const outcomes: Outcome[] = [];
    for (const batch of batches(parsed.rows)) outcomes.push(...await upsertInvoices(tx, sellerId, batch));
    for (const [i, row] of parsed.rows.entries()) {
      const outcome = outcomes[i]!;
      // A concurrent spreadsheet may have inserted the number since preview. Roll back the whole scan.
      if (file.createOnly && outcome !== "created") throw new RuleError("This bill already exists.");
      if (outcome === "created") created++;
      else if (outcome === "updated") updated++;
      else skipped.push({ rowNumber: row.rowNumber, invoiceNumber: row.invoice_number, reason: outcome.skipped });
    }
    const scored = await scoreOpenInvoices(tx, sellerId, asOf);

    const batch = await tx.query<{ id: number }>(
      `insert into invoice_intake_batches (seller_id, file_name, file_sha256, rows_total, invoices_created,
         invoices_updated, rows_skipped, rows_rejected, duplicate_of_batch_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
      [sellerId, fileName, sha, parsed.totalRows, created, updated, skipped.length, parsed.rejected.length, duplicateOfBatchId],
    );
    const batchId = Number(batch.rows[0]!.id);
    for (const batch of batches(parsed.rejected)) {
      await tx.query(
        `insert into invoice_intake_rejections (batch_id, row_number, reason, raw)
         select $1, r."rowNumber", r.reason, r.raw from jsonb_to_recordset($2::jsonb) as r("rowNumber" int, reason text, raw jsonb)`,
        [batchId, JSON.stringify(batch)],
      );
    }
    await appendAudit(tx, {
      actor,
      action: "invoice_intake.batch",
      entityType: "invoice_intake_batch",
      entityId: batchId,
      payload: {
        sellerId, fileName, sha256: sha, rows: parsed.totalRows, invoicesCreated: created, invoicesUpdated: updated,
        skipped: skipped.length, rejected: parsed.rejected.length, duplicateOfBatchId, scored,
      },
    });

    return {
      batchId, totalRows: parsed.totalRows, invoicesCreated: created, invoicesUpdated: updated,
      skipped, rejected: parsed.rejected, duplicateOfBatchId, scored,
    };
  });
}

type Outcome = "created" | "updated" | { skipped: string };

/** Saves a group of rows and says what happened to each, in the same order. The readers refuse a bill number that repeats in a file. */
async function upsertInvoices(tx: Db, sellerId: number, rows: SavableRow[]): Promise<Outcome[]> {
  const existing = new Map((await tx.query<{ invoice_number: string; status: string; amount: string; invoice_date: string; buyer_code: string; in_dispute: boolean }>(
    `select i.invoice_number, i.status::text as status, i.amount::text, i.invoice_date::text, b.buyer_code,
            exists (select 1 from invoice_disputes d where d.invoice_id = i.id and d.resolved_at is null) as in_dispute
       from invoices i join buyers b on b.id = i.buyer_id where i.seller_id = $1 and i.invoice_number = any($2::text[]) for update of i`,
    [sellerId, rows.map((r) => r.invoice_number)],
  )).rows.map((r) => [r.invoice_number, r]));

  const reasonToSkip = (r: SavableRow): string | null => {
    const saved = existing.get(r.invoice_number);
    if (!saved) return null;
    if (saved.status === "paid" || saved.status === "written_off") return `invoice already ${saved.status.replace("_", " ")}; not changed by intake`;
    if (saved.buyer_code === r.buyer_code) return null;
    if (saved.status === "disputed" || saved.in_dispute) return "Resolve the open dispute before changing the buyer.";
    // Bill numbers often restart every April: never overwrite one buyer's bill with another's.
    return saved.invoice_date === r.invoice_date ? null : `this bill number is already used for another buyer's bill of ${saved.invoice_date}`;
  };
  const skipped = new Map(rows.map((r) => [r.invoice_number, reasonToSkip(r)]));
  const keep = rows.filter((r) => !skipped.get(r.invoice_number));

  // One entry per buyer, read from all their rows in order: the last name wins, and a blank never erases an earlier value.
  const buyers = new Map<string, Record<"code" | "name" | "gstin" | "contact" | "phone" | "email" | "language" | "first_language" | "city", string | undefined>>();
  for (const r of keep) {
    const b = buyers.get(r.buyer_code);
    buyers.set(r.buyer_code, {
      code: r.buyer_code, name: r.buyer_name, gstin: r.buyer_gstin ?? b?.gstin, contact: r.buyer_contact ?? b?.contact, phone: r.buyer_phone ?? b?.phone,
      email: r.buyer_email ?? b?.email, language: r.buyer_language ?? b?.language, first_language: b ? b.first_language : r.newBuyerLanguage, city: r.buyer_city ?? b?.city,
    });
  }
  await tx.query(
    `insert into buyers (seller_id, buyer_code, name, gstin, contact_name, phone, email, preferred_language, city)
     select $1, r.code, r.name, r.gstin, r.contact, r.phone, r.email,
            -- What the file says, else what is saved, else the choice for new buyers.
            coalesce(r.language, (select b.preferred_language from buyers b where b.seller_id = $1 and b.buyer_code = r.code), r.first_language, 'en'), r.city
       from jsonb_to_recordset($2::jsonb) as r(code text, name text, gstin text, contact text, phone text, email text, language text, first_language text, city text)
     -- A blank in the file never erases what is saved.
     on conflict (seller_id, buyer_code) do update set name = excluded.name, gstin = coalesce(excluded.gstin, buyers.gstin),
       contact_name = coalesce(excluded.contact_name, buyers.contact_name), phone = coalesce(excluded.phone, buyers.phone),
       email = coalesce(excluded.email, buyers.email), preferred_language = excluded.preferred_language,
       city = coalesce(excluded.city, buyers.city), updated_at = now()`,
    [sellerId, JSON.stringify([...buyers.values()])],
  );

  const bills = keep.map((r) => {
    const saved = existing.get(r.invoice_number);
    let { amount, amount_paid } = r;
    // The file has only what is still owed: keep the bill total, and count the difference as paid.
    if (r.pendingOnly && saved) {
      amount = Math.max(Number(saved.amount), r.amount);
      amount_paid = Math.round((amount - r.amount) * 100) / 100;
    }
    return {
      number: r.invoice_number, buyer: r.buyer_code, billed: r.invoice_date, accepted: r.acceptance_date, agreed: r.agreed_due_date, due: r.due_date,
      amount, amount_paid, paid_on: r.paid_on, disputed: r.disputed,
      // Status from the row; a promise or dispute recorded in Rinmukti stays until it is resolved.
      status: r.paid_on ? "paid" : amount_paid > 0 ? "part_paid" : "open",
    };
  });
  const created = new Map((await tx.query<{ invoice_number: string; inserted: boolean }>(
    `insert into invoices (seller_id, buyer_id, invoice_number, invoice_date, acceptance_date, agreed_due_date,
       due_date, amount, amount_paid, paid_on, disputed_in_past, status)
     select $1, (select b.id from buyers b where b.seller_id = $1 and b.buyer_code = r.buyer), r.number, r.billed, r.accepted, r.agreed,
            r.due, r.amount, r.amount_paid, r.paid_on, r.disputed, r.status::invoice_status
       from jsonb_to_recordset($2::jsonb) as r(number text, buyer text, billed date, accepted date, agreed date, due date, amount numeric,
         amount_paid numeric, paid_on date, disputed boolean, status text)
     on conflict (seller_id, invoice_number) do update set
       buyer_id = excluded.buyer_id, invoice_date = excluded.invoice_date, acceptance_date = excluded.acceptance_date,
       agreed_due_date = excluded.agreed_due_date, due_date = excluded.due_date, amount = excluded.amount,
       amount_paid = greatest(invoices.amount_paid, excluded.amount_paid),
       paid_on = excluded.paid_on, disputed_in_past = invoices.disputed_in_past or excluded.disputed_in_past,
       status = case when excluded.status = 'paid' then 'paid'::invoice_status
                     when invoices.status in ('promise_to_pay', 'disputed') then invoices.status
                     when greatest(invoices.amount_paid, excluded.amount_paid) > 0 then 'part_paid'::invoice_status
                     else 'open'::invoice_status end,
       updated_at = now()
     returning invoice_number, (xmax = 0) as inserted`,
    [sellerId, JSON.stringify(bills)],
  )).rows.map((r) => [r.invoice_number, r.inserted]));

  // A paid export states the cumulative bill total. Record only money not already
  // allocated to this bill, keeping each confirmed gateway receipt on its own date.
  await tx.query(
    `insert into invoice_payments (invoice_id, source, external_ref, amount, paid_on)
     select ledger.id, 'books_import', 'books:' || $1::text || ':' || r.number, r.amount - ledger.credited, r.paid_on
       from jsonb_to_recordset($2::jsonb) as r(number text, amount numeric, paid_on date)
       cross join lateral (select i.id, coalesce((select sum(p.amount) from invoice_payments p where p.invoice_id = i.id), 0) as credited
                             from invoices i where i.seller_id = $1::bigint and i.invoice_number = r.number) ledger
      where ledger.credited < r.amount
     -- Only after a cash or bank payment on this bill was undone: the books now cover that part too.
     on conflict (source, external_ref) do update set amount = invoice_payments.amount + excluded.amount, paid_on = excluded.paid_on`,
    [sellerId, JSON.stringify(keep.filter((r) => r.paid_on).map((r) => ({ number: r.invoice_number, amount: r.amount, paid_on: r.paid_on })))],
  );

  return rows.map((r) => {
    const reason = skipped.get(r.invoice_number);
    return reason ? { skipped: reason } : created.get(r.invoice_number) ? "created" : "updated";
  });
}

interface OpenInvoiceRow {
  id: number;
  buyer_id: number;
  amount: string;
  amount_paid: string;
  due_date: string;
  acceptance_date: string;
  agreed_due_date: string | null;
}

/**
 * Scores every open invoice of a seller from its buyer's settled history, and stores the result
 * on the invoice and in invoice_scores, then replans reminders. Paid and written-off invoices are never rescored.
 */
export async function scoreOpenInvoices(db: Db, sellerId: number, asOf: string): Promise<number> {
  return (await refreshCollections(db, sellerId, asOf)).scored;
}

/** Run in the caller's transaction. A briefing needs new scores only when a promise broke. */
export async function refreshCollections(db: Db, sellerId: number, asOf: string, at?: Date, mode: "all" | "on-miss" = "all") {
  await lockBusiness(db, sellerId);
  const { broken, ownerTasks } = await settleCommitments(db, sellerId, asOf, at);
  const scored = mode === "on-miss" && !broken ? 0 : await scoreAfterSettlement(db, sellerId, asOf);
  return { scored, ownerTasks };
}

async function scoreAfterSettlement(db: Db, sellerId: number, asOf: string): Promise<number> {
  const settings = await loadSellerSettings(db, sellerId);
  const cfg = settings.latePay;
  const { lookbackDays, responseDays } = settings.collections.ignoredReminder;
  const seller = (await db.query<{ enterprise_size: EnterpriseSize; udyam_number: string | null; is_trader: boolean }>(
    "select enterprise_size::text as enterprise_size, udyam_number, is_trader from sellers where id = $1",
    [sellerId],
  )).rows[0];
  if (!seller) throw new Error(`seller ${sellerId} not found`);

  const open = (await db.query<OpenInvoiceRow>(
    `select id, buyer_id, amount::text, amount_paid::text, due_date::text, acceptance_date::text, agreed_due_date::text
       from invoices where seller_id = $1 and status not in ('paid', 'written_off')`,
    [sellerId],
  )).rows;
  if (open.length === 0) {
    await planInvoiceReminders(db, sellerId);
    return 0;
  }

  const hist = (await db.query<{ buyer_id: number; amount: string; due_date: string; paid_on: string; disputed_in_past: boolean; partly: boolean }>(
    `select i.buyer_id, i.amount::text, i.due_date::text, i.paid_on::text, i.disputed_in_past,
            (select count(*) > 1 from invoice_payments p where p.invoice_id = i.id) as partly
       from invoices i where i.seller_id = $1 and i.status = 'paid' order by i.due_date, i.id`,
    [sellerId],
  )).rows;
  const historyByBuyer = new Map<number, PaidInvoice[]>();
  for (const h of hist) {
    const list = historyByBuyer.get(Number(h.buyer_id)) ?? [];
    list.push({ amount: Number(h.amount), dueDate: h.due_date, paidDate: h.paid_on, disputed: h.disputed_in_past, paidInParts: h.partly });
    historyByBuyer.set(Number(h.buyer_id), list);
  }
  // A reminder counts as ignored when the buyer neither opened its link nor paid any of its invoices
  // within responseDays of it being sent. Only the last lookbackDays count (both are seller settings).
  const ignored = (await db.query<{ buyer_id: number; n: number }>(
    `select m.buyer_id, count(*)::int as n from reminder_messages m
      where m.seller_id = $1 and m.sent_on > $2::date - $3::int and m.sent_on <= $2::date - $4::int and m.link_opened_at is null
        and m.delivery in ('simulated', 'submitted', 'delivered')
        and not exists (select 1 from invoice_payments p where p.invoice_id = any(m.invoice_ids) and p.paid_on <= m.sent_on + $4::int)
      group by m.buyer_id`,
    [sellerId, asOf, lookbackDays, responseDays],
  )).rows;
  const ignoredByBuyer = new Map(ignored.map((r) => [Number(r.buyer_id), Number(r.n)]));
  // A missed date counts once per buyer and date, however many invoices it covered.
  const broken = (await db.query<{ buyer_id: number; n: number }>(
    `select buyer_id, count(distinct promised_on)::int as n from invoice_promises
      where seller_id = $1 and status = 'broken' and promised_on > $2::date - $3::int group by buyer_id`,
    [sellerId, asOf, lookbackDays],
  )).rows;
  const brokenByBuyer = new Map(broken.map((r) => [Number(r.buyer_id), Number(r.n)]));
  const promised = (await db.query<{ invoice_id: number; promised_on: string }>(
    "select invoice_id, promised_on::text from invoice_promises where seller_id = $1 and status = 'active'",
    [sellerId],
  )).rows;
  const promisedByInvoice = new Map(promised.map((r) => [Number(r.invoice_id), r.promised_on]));
  const overdueByBuyer = new Map<number, number>(); // buyer -> open invoices past due
  for (const o of open) {
    if (o.due_date < asOf) overdueByBuyer.set(Number(o.buyer_id), (overdueByBuyer.get(Number(o.buyer_id)) ?? 0) + 1);
  }

  const scores = open.map((o) => {
    const input: LatePayInput = {
      invoiceAmount: Number(o.amount) - Number(o.amount_paid),
      dueDate: o.due_date,
      asOf,
      history: historyByBuyer.get(Number(o.buyer_id)) ?? [],
      otherOverdueCount: (overdueByBuyer.get(Number(o.buyer_id)) ?? 0) - (o.due_date < asOf ? 1 : 0),
      ignoredReminders: ignoredByBuyer.get(Number(o.buyer_id)) ?? 0,
      brokenPromises: brokenByBuyer.get(Number(o.buyer_id)) ?? 0,
    };
    const result = scoreLatePayment(input, cfg);
    // Expect the money on the promised date, unless this buyer recently missed one: then the later of the two.
    const promisedOn = promisedByInvoice.get(Number(o.id));
    const expectedPayDate =
      promisedOn && (input.brokenPromises === 0 || !result.expectedPayDate || result.expectedPayDate < promisedOn)
        ? promisedOn
        : result.expectedPayDate;
    const terms = statutoryTerms({
      acceptanceDate: o.acceptance_date,
      agreedDueDate: o.agreed_due_date,
      supplierSize: seller.enterprise_size,
      supplierUdyamRegistered: Boolean(seller.udyam_number),
      supplierIsTrader: seller.is_trader,
    });
    return {
      id: o.id, score: result.score, band: result.band, reasons: result.reasons, expected: expectedPayDate,
      statutory: terms.statutoryDueDate, msmed: terms.msmedApplies, s43bh: terms.section43BhApplies,
      inputs: { ...input, history: input.history.length },
    };
  });
  for (const batch of batches(scores)) {
    const rows = JSON.stringify(batch);
    await db.query(
      `update invoices i set late_score = r.score, late_band = r.band, expected_pay_date = r.expected, statutory_due_date = r.statutory,
         msmed_applies = r.msmed, s43bh_applies = r.s43bh, scored_at = now()
         from jsonb_to_recordset($1::jsonb) as r(id bigint, score numeric, band text, expected date, statutory date, msmed boolean, s43bh boolean)
        where i.id = r.id`,
      [rows],
    );
    await db.query(
      `insert into invoice_scores (invoice_id, rule_version, as_of, score, band, reasons, expected_pay_date, statutory_due_date, inputs)
       select r.id, $2, $3, r.score, r.band, r.reasons, r.expected, r.statutory, r.inputs
         from jsonb_to_recordset($1::jsonb) as r(id bigint, score numeric, band text, reasons jsonb, expected date, statutory date, inputs jsonb)`,
      [rows, LATE_PAY_RULE_VERSION, asOf],
    );
  }
  await planInvoiceReminders(db, sellerId);
  return open.length;
}

export interface ReceivableItem {
  invoiceId: number;
  invoiceNumber: string;
  buyerCode: string;
  buyerName: string;
  buyerCity: string;
  dueDate: string;
  daysToDue: number; // negative = overdue
  outstanding: number;
  status: string;
  score: number;
  band: RiskBand;
  reasons: Reason[];
  expectedPayDate: string | null;
  statutoryDueDate: string | null;
  s43bhApplies: boolean;
  /** Date the buyer promised to pay, while that promise is active. */
  promisedOn: string | null;
  /** Nothing paid yet, so there is nothing to base a prediction on. */
  newBuyer: boolean;
}

export interface ReceivablesSummary {
  openInvoices: number;
  outstanding: number;
  overdue: number;
  /** Outstanding on HIGH-band invoices. */
  atRisk: number;
  /** Outstanding expected to arrive within expectedWithinDays, by expected pay date. */
  expectedSoon: number;
  /** Days sales outstanding over the last dsoPeriodDays of credit sales. */
  dso: number;
  /** Seller settings behind the two figures above. */
  expectedWithinDays: number;
  dsoPeriodDays: number;
}

const BAND_ORDER = "case late_band when 'HIGH' then 0 when 'MEDIUM' then 1 else 2 end";

/** Filters for unpaid bills. All given filters apply together. */
export interface ReceivablesFilter {
  band?: RiskBand;
  buyerCode?: string;
  status?: "open" | "part_paid" | "promise_to_pay" | "disputed";
  /** overdue = due before today, the same rule as the overview's overdue total; week = due today or in the next 6 days. */
  due?: "overdue" | "week";
  dueFrom?: string;
  dueTo?: string;
  /** Part of a bill number, buyer name or buyer code. */
  q?: string;
}

/** Open invoices, riskiest first, then soonest due. `matched` counts every match, even past the limit. */
export async function getReceivables(
  db: Db,
  sellerId: number,
  asOf: string,
  opts: ReceivablesFilter & { limit?: number } = {},
  forecastBills?: OpenBill[],
): Promise<{ items: ReceivableItem[]; summary: ReceivablesSummary; matched: { bills: number; outstanding: number } }> {
  const params: unknown[] = [sellerId, asOf];
  let filter = "";
  const where = (value: string | undefined, sql: (p: string) => string) => {
    if (!value) return;
    params.push(value);
    filter += ` and ${sql(`$${params.length}`)}`;
  };
  where(opts.band, (p) => `i.late_band = ${p}`);
  where(opts.buyerCode?.toUpperCase(), (p) => `b.buyer_code = ${p}`);
  where(opts.status, (p) => `i.status::text = ${p}`);
  where(opts.dueFrom, (p) => `i.due_date >= ${p}::date`);
  where(opts.dueTo, (p) => `i.due_date <= ${p}::date`);
  // strpos, not LIKE: a % or _ in the search text is just that character.
  const q = opts.q?.trim().toLowerCase();
  if (q) {
    // Bill numbers are saved without spaces or signs, so "TX/12-7" has to find TX127. Signs alone match no number.
    params.push(q, normaliseInvoiceNumber(q));
    const [text, number] = [`$${params.length - 1}`, `$${params.length}`];
    filter += ` and (strpos(i.invoice_number, nullif(${number}, '')) > 0 or strpos(lower(b.name), ${text}) > 0 or strpos(lower(b.buyer_code), ${text}) > 0)`;
  }
  if (opts.due === "overdue") filter += " and i.due_date < $2::date";
  if (opts.due === "week") filter += " and i.due_date between $2::date and $2::date + 6";
  const matching = `from invoices i join buyers b on b.id = i.buyer_id
      where i.seller_id = $1 and $2::date is not null and i.status not in ('paid', 'written_off')${filter}`;
  const matched = (await db.query<{ n: number; amount: string }>(
    `select count(*)::int as n, coalesce(sum(i.amount - i.amount_paid), 0)::text as amount ${matching}`, params,
  )).rows[0]!;
  const rows = await db.query<{
    id: number; invoice_number: string; buyer_code: string; name: string; city: string; due_date: string;
    days_to_due: number; outstanding: string; status: string; late_score: string; late_band: RiskBand;
    expected_pay_date: string | null; statutory_due_date: string | null; s43bh_applies: boolean; reasons: Reason[] | null; promised_on: string | null; new_buyer: boolean;
  }>(
    `select i.id, i.invoice_number, b.buyer_code, b.name, b.city, i.due_date::text, (i.due_date - $2::date) as days_to_due,
            (i.amount - i.amount_paid)::text as outstanding, i.status::text as status, i.late_score::text, i.late_band,
            i.expected_pay_date::text, i.statutory_due_date::text, coalesce(i.s43bh_applies, false) as s43bh_applies,
            (select p.promised_on::text from invoice_promises p where p.invoice_id = i.id and p.status = 'active') as promised_on,
            not exists (select 1 from invoices h where h.buyer_id = b.id and h.status = 'paid') as new_buyer,
            (select s.reasons from invoice_scores s where s.invoice_id = i.id order by s.id desc limit 1) as reasons
       ${matching}
      order by ${BAND_ORDER}, i.late_score desc, i.due_date, i.id
      limit $${params.length + 1}`,
    [...params, opts.limit ?? 1000],
  );

  const { expectedWithinDays, dsoPeriodDays } = (await loadSellerSettings(db, sellerId)).collections.cashView;
  const totals = (await db.query<{ n: number; outstanding: string; overdue: string; at_risk: string; sales90: string }>(
    `select count(*) filter (where status not in ('paid', 'written_off'))::int as n,
            coalesce(sum(amount - amount_paid) filter (where status not in ('paid', 'written_off')), 0)::text as outstanding,
            coalesce(sum(amount - amount_paid) filter (where status not in ('paid', 'written_off') and due_date < $2::date), 0)::text as overdue,
            coalesce(sum(amount - amount_paid) filter (where status not in ('paid', 'written_off') and late_band = 'HIGH'), 0)::text as at_risk,
            coalesce(sum(amount) filter (where invoice_date > $2::date - $3::int and invoice_date <= $2::date), 0)::text as sales90
       from invoices where seller_id = $1`,
    [sellerId, asOf, dsoPeriodDays],
  )).rows[0]!;

  return {
    matched: { bills: matched.n, outstanding: Number(matched.amount) },
    items: rows.rows.map((r) => ({
      invoiceId: Number(r.id),
      invoiceNumber: r.invoice_number,
      buyerCode: r.buyer_code,
      buyerName: r.name,
      buyerCity: r.city,
      dueDate: r.due_date,
      daysToDue: Number(r.days_to_due),
      outstanding: Number(r.outstanding),
      status: r.status,
      score: Number(r.late_score),
      band: r.late_band,
      reasons: r.reasons ?? [],
      expectedPayDate: r.expected_pay_date,
      statutoryDueDate: r.statutory_due_date,
      s43bhApplies: r.s43bh_applies,
      promisedOn: r.promised_on,
      newBuyer: r.new_buyer,
    })),
    summary: {
      openInvoices: totals.n,
      outstanding: Number(totals.outstanding),
      overdue: Number(totals.overdue),
      atRisk: Number(totals.at_risk),
      expectedSoon: expectedTotal(forecastBills ?? await loadCashBills(db, sellerId, asOf), asOf, asOf, addDays(asOf, expectedWithinDays - 1)),
      dso: dso(Number(totals.outstanding), Number(totals.sales90), dsoPeriodDays),
      expectedWithinDays,
      dsoPeriodDays,
    },
  };
}
