/**
 * M10: buyers pay invoices from the link in their reminder.
 *
 * The rule from M5 holds: nothing a buyer does in the app can mark an invoice paid. (Cash and bank deposits
 * are recorded by the business itself, see offlinePayments.ts.) A payment link is created at the gateway for the invoices the buyer chose; only a signature-verified gateway event (handled in
 * payments.ts) posts money, once per event and once per gateway payment. The money is allocated to
 * the chosen invoices, oldest due date first; anything above what is still due is kept as
 * unallocated credit for the seller to sort out, never silently dropped.
 */
import { randomBytes } from "node:crypto";
import { addDays, istDate } from "@rinmukti/core";
import { appendAudit } from "./audit";
import type { Db } from "./client";
import type { PaymentGateway, WebhookResult } from "./payments";
import { PaymentError } from "./payments";
import { buyerProofs, type BuyerProofView } from "./paymentProofs";
import { buyerDisputes } from "./disputes";
import { listPlans } from "./installments";
import { settlePromises } from "./promises";
import { planInvoiceReminders } from "./reminders";
import { lockBusiness } from "./lockBusiness";
import { loadSellerSettings } from "./loadSettings";

const PAYABLE = ["open", "part_paid", "promise_to_pay"];
const TOKEN_RE = /^[A-Za-z0-9_-]{8,64}$/;

export interface BuyerInvoiceView {
  id: number;
  number: string;
  invoiceDate: string;
  dueDate: string;
  amountPaise: number;
  paidPaise: number;
  outstandingPaise: number;
  status: string;
  payable: boolean;
  /** Date the buyer has promised, if any. */
  promisedOn: string | null;
  /** The buyer may (still) choose a date for this invoice. */
  promisable: boolean;
}

export interface BuyerPageView {
  /** The language this buyer gets reminders in. */
  language: string;
  disputes: Awaited<ReturnType<typeof buyerDisputes>>;
  plans: Awaited<ReturnType<typeof listPlans>>;
  sellerName: string;
  buyerName: string;
  contactName: string | null;
  invoices: BuyerInvoiceView[];
  totalPayablePaise: number;
  /** Dates the buyer may choose from. */
  promise: { from: string; until: string };
  /** The last 30 days only. This link may have been forwarded, and older payments need a code (buyerAccess.ts). */
  /** Sent or answered in the same 30 days, and every one still waiting. */
  proofs: BuyerProofView[];
  receipts: Array<{ receiptNo: string; token: string; amountPaise: number; paidAt: string }>;
  /** A checkout that was opened and has no result yet. */
  started: { url: string; amountPaise: number; at: string } | null;
}

async function buyerByToken(db: Db, token: string) {
  if (!TOKEN_RE.test(token)) return null;
  const r = await db.query<{ id: number; seller_id: number; name: string; contact_name: string | null; phone: string | null; email: string | null; legal_name: string; language: string }>(
    `select b.id, b.seller_id, b.name, b.contact_name, b.phone, b.email, s.legal_name, b.preferred_language as language
       from buyers b join sellers s on s.id = b.seller_id where b.pay_token = $1`,
    [token],
  );
  return r.rows[0] ?? null;
}

/** What the buyer sees behind the reminder link: every unsettled invoice and recent receipts. */
export async function getBuyerPage(db: Db, token: string, now = new Date()): Promise<BuyerPageView | null> {
  const b = await buyerByToken(db, token);
  if (!b) return null;
  const today = istDate(now);
  const { maxDaysAhead, maxPerInvoice } = (await loadSellerSettings(db, Number(b.seller_id))).collections.promise;
  const until = addDays(today, maxDaysAhead);
  const inv = await db.query<{
    id: number; invoice_number: string; invoice_date: string; due_date: string; amount: string; paid: string; status: string;
    promised_on: string | null; made: number;
  }>(
    `select id, invoice_number, invoice_date::text, due_date::text, (amount * 100)::bigint::text as amount,
            (amount_paid * 100)::bigint::text as paid, status::text as status,
            (select p.promised_on::text from invoice_promises p where p.invoice_id = invoices.id and p.status = 'active') as promised_on,
            (select count(*)::int from invoice_promises p where p.invoice_id = invoices.id) as made
       from invoices where buyer_id = $1 and status not in ('paid', 'written_off') order by due_date, id`,
    [b.id],
  );
  const plans = await listPlans(db, Number(b.seller_id), Number(b.id));
  const reserved = new Set(plans.filter(p => ["pending", "active"].includes(p.status)).map(p => p.invoice));
  const invoices = inv.rows.map((r) => {
    const amountPaise = Number(r.amount);
    const paidPaise = Number(r.paid);
    const payable = PAYABLE.includes(r.status) && amountPaise - paidPaise >= 100;
    return {
      id: Number(r.id),
      number: r.invoice_number,
      invoiceDate: r.invoice_date,
      dueDate: r.due_date,
      amountPaise,
      paidPaise,
      outstandingPaise: amountPaise - paidPaise,
      status: r.status,
      payable,
      promisedOn: r.promised_on,
      promisable: payable && !reserved.has(Number(r.id)) && r.due_date <= until && Number(r.made) < maxPerInvoice,
    };
  });
  const rec = await db.query<{ receipt_no: string; receipt_token: string; amount: string; paid_at: Date | string }>(
    `select receipt_no, receipt_token, amount_paise::text as amount, paid_at from invoice_gateway_payments
      where buyer_id = $1 and paid_at > $2 order by paid_at desc limit 5`,
    [b.id, new Date(now.getTime() - 30 * 86_400_000)],
  );
  const started = (await db.query<{ url: string; amount: string; at: Date }>(
    `select short_url as url, amount_paise::text as amount, created_at as at from invoice_payment_links
      where buyer_id = $1 and status = 'created' and short_url is not null and expires_at > $2 and invoice_ids <@ $3::bigint[] order by id desc limit 1`,
    [b.id, now, invoices.filter((i) => i.payable).map((i) => i.id)])).rows[0];
  return {
    started: started ? { url: started.url, amountPaise: Number(started.amount), at: new Date(started.at).toISOString() } : null,
    disputes: await buyerDisputes(db, Number(b.id)),
    proofs: await buyerProofs(db, Number(b.id), new Date(now.getTime() - 30 * 86_400_000)),
    plans,
    language: b.language,
    sellerName: b.legal_name,
    buyerName: b.name,
    contactName: b.contact_name,
    invoices,
    totalPayablePaise: invoices.filter((i) => i.payable).reduce((s, i) => s + i.outstandingPaise, 0),
    promise: { from: today, until },
    receipts: rec.rows.map((r) => ({
      receiptNo: r.receipt_no,
      token: r.receipt_token,
      amountPaise: Number(r.amount),
      paidAt: new Date(r.paid_at).toISOString(),
    })),
  };
}

export interface InvoiceLinkView {
  linkId: number;
  shortUrl: string;
  amountPaise: number;
  invoiceIds: number[];
  reused: boolean;
}

/**
 * Creates (or reuses, while it is still valid) a gateway payment link for the chosen invoices of
 * the buyer behind the token. "all" means every payable invoice.
 */
export async function createInvoicePaymentLink(
  db: Db,
  gateway: PaymentGateway,
  token: string,
  choice: number[] | "all",
  now = new Date(),
  installment?: { plan: number; step: number; remaining: number },
): Promise<InvoiceLinkView> {
  const page = await getBuyerPage(db, token, now);
  const b = await buyerByToken(db, token);
  if (!page || !b) throw new PaymentError("payment link not found");
  const payable = page.invoices.filter((i) => i.payable);
  const chosen = choice === "all" ? payable : payable.filter((i) => choice.includes(i.id));
  if (choice !== "all" && chosen.length !== new Set(choice).size) {
    throw new PaymentError("one of these invoices cannot be paid here (already paid, disputed or not yours)");
  }
  if (chosen.length === 0) throw new PaymentError("nothing to pay");
  const invoiceIds = chosen.map((i) => i.id).sort((a, z) => a - z);
  let amountPaise = chosen.reduce((s, i) => s + i.outstandingPaise, 0);
  if (installment) {
    const plan = page.plans.find(p => p.id === installment.plan && p.status === "active" && p.invoice === invoiceIds[0]);
    const index = plan?.schedule.findIndex(s => s.remaining > 0);
    const step = plan?.schedule[installment.step];
    if (invoiceIds.length !== 1 || !step || index !== installment.step ||
        step.remaining !== installment.remaining || step.remaining > amountPaise) {
      throw new PaymentError("This installment changed. Refresh the payment page.");
    }
    // If a separate partial payment left less than ₹1, show and charge the gateway minimum.
    amountPaise = Math.max(100, step.remaining);
  }

  // Same invoices, same amount, still valid for at least 15 minutes: send the buyer to the same link.
  const existing = await db.query<{ id: number; short_url: string }>(
    `select id, short_url from invoice_payment_links
      where buyer_id = $1 and provider = $2 and invoice_ids = $3::bigint[] and amount_paise = $4 and status = 'created'
        and short_url is not null and expires_at > $5 order by id desc limit 1`,
    [b.id, gateway.name, invoiceIds, amountPaise, new Date(now.getTime() + 15 * 60_000)],
  );
  if (existing.rows[0]) {
    return { linkId: Number(existing.rows[0].id), shortUrl: existing.rows[0].short_url, amountPaise, invoiceIds, reused: true };
  }

  const referenceId = `RMI${b.id}-${randomBytes(6).toString("hex")}`;
  const validDays = (await loadSellerSettings(db, Number(b.seller_id))).collections.paymentLinkValidDays;
  const expiresAt = new Date(now.getTime() + validDays * 24 * 60 * 60_000);
  const inserted = await db.transaction(async (tx) => {
    // The page was read before this: a bill corrected or paid since must not be charged at its old balance.
    const now = await tx.query<{ paise: string }>(
      `select ((amount - amount_paid) * 100)::bigint::text as paise from invoices
        where id = any($1::bigint[]) and buyer_id = $2 order by id for update`,
      [invoiceIds, b.id],
    );
    if (now.rows.reduce((s, r) => s + Number(r.paise), 0) !== chosen.reduce((s, i) => s + i.outstandingPaise, 0)) {
      throw new PaymentError("The amount changed. Refresh the payment page.");
    }
    return tx.query<{ id: number }>(
      `insert into invoice_payment_links (seller_id, buyer_id, invoice_ids, provider, reference_id, amount_paise, expires_at)
       values ($1, $2, $3, $4, $5, $6, $7) returning id`,
      [b.seller_id, b.id, invoiceIds, gateway.name, referenceId, amountPaise, expiresAt],
    );
  });
  const linkId = Number(inserted.rows[0]!.id);

  let created: { providerLinkId: string; shortUrl: string };
  try {
    created = await gateway.createLink({
      referenceId,
      amountPaise,
      description: `${b.legal_name}: ${chosen.length === 1 ? `invoice ${chosen[0]!.number}` : `${chosen.length} invoices`}`.slice(0, 2048),
      customer: {
        name: b.name,
        // Demo data uses deliberately invalid numbers (+910...), which a real gateway would reject.
        ...(/^\+91[6-9]\d{9}$/.test(b.phone ?? "") ? { contact: b.phone! } : {}),
        ...(b.email ? { email: b.email } : {}),
      },
      expireBy: expiresAt,
      notes: { buyer_id: String(b.id), invoices: chosen.map((i) => i.number).join(",").slice(0, 250) },
    });
  } catch (e) {
    await db.query("update invoice_payment_links set status = 'cancelled', updated_at = now() where id = $1", [linkId]);
    console.error(e instanceof Error ? e.message : "The payment link could not be created");
    throw new PaymentError("The payment page could not be opened. Nothing was charged. Try again in a few minutes.");
  }

  await db.transaction(async (tx) => {
    await tx.query(
      "update invoice_payment_links set provider_link_id = $2, short_url = $3, updated_at = now() where id = $1",
      [linkId, created.providerLinkId, created.shortUrl],
    );
    await appendAudit(tx, {
      actor: `buyer:${b.id}`,
      action: "invoice_payment_link.created",
      entityType: "buyer",
      entityId: Number(b.id),
      payload: { linkId, provider: gateway.name, providerLinkId: created.providerLinkId, amountPaise, invoiceIds },
      at: now,
    });
  });
  return { linkId, shortUrl: created.shortUrl, amountPaise, invoiceIds, reused: false };
}

/** Puts money on one bill, whichever way it came in. The caller holds the bill's lock and has checked what is owed. */
export async function creditInvoice(
  tx: Db, inv: { id: number; paise: number; settled: boolean }, paidOn: string,
  from: { source: "gateway" | "cash" | "bank"; ref: string; gatewayPaymentId?: number; offlinePaymentId?: number },
) {
  await tx.query(
    `insert into invoice_payments (invoice_id, source, external_ref, amount, paid_on, gateway_payment_id, offline_payment_id)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [inv.id, from.source, from.ref, inv.paise / 100, paidOn, from.gatewayPaymentId ?? null, from.offlinePaymentId ?? null],
  );
  await tx.query(
    `update invoices set amount_paid = amount_paid + $2::numeric / 100,
       status = case when $3 then 'paid'::invoice_status
                     when status in ('disputed', 'promise_to_pay') then status else 'part_paid'::invoice_status end,
       paid_on = case when $3 then $4::date else paid_on end, updated_at = now()
     where id = $1`,
    [inv.id, inv.paise, inv.settled, paidOn],
  );
}

/**
 * Called by the webhook handler, inside its transaction, for a paid payment link.
 * Returns null when the link is not an invoice link.
 */
export async function postInvoiceGatewayPayment(
  tx: Db,
  provider: string,
  providerLinkId: string,
  pay: { id: string; amount: number; method?: string; createdAt?: number },
  gatewayEventId: number,
  eventId: string,
): Promise<WebhookResult | null> {
  const owner = (await tx.query<{ seller_id: number }>(
    "select seller_id from invoice_payment_links where provider = $1 and provider_link_id = $2", [provider, providerLinkId],
  )).rows[0];
  if (!owner) return null;
  await lockBusiness(tx, owner.seller_id);
  const link = (await tx.query<{ id: number; seller_id: number; buyer_id: number; invoice_ids: Array<number | string>; amount: string; code: string }>(
    `select l.id, l.seller_id, l.buyer_id, l.invoice_ids, l.amount_paise::text as amount, s.code
       from invoice_payment_links l join sellers s on s.id = l.seller_id
      where l.provider = $1 and l.provider_link_id = $2 for update of l`,
    [provider, providerLinkId],
  )).rows[0];
  if (!link) return null;

  const paidAt = pay.createdAt ? new Date(pay.createdAt * 1000) : new Date();
  const receiptToken = randomBytes(16).toString("hex");
  const ins = await tx.query<{ id: number }>(
    `insert into invoice_gateway_payments (link_id, buyer_id, provider, provider_payment_id, amount_paise, method, paid_at,
       gateway_event_id, receipt_no, receipt_token)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9) on conflict (provider, provider_payment_id) do nothing returning id`,
    [link.id, link.buyer_id, provider, pay.id, pay.amount, pay.method ?? null, paidAt, gatewayEventId, receiptToken],
  );
  if (!ins.rows[0]) return { httpStatus: 200, outcome: "duplicate_payment", detail: `payment ${pay.id} already posted` };
  const gatewayPaymentId = Number(ins.rows[0].id);
  const receiptNo = `${link.code}-${new Date(paidAt.getTime() + 330 * 60_000).getUTCFullYear()}-${String(gatewayPaymentId).padStart(6, "0")}`;
  await tx.query("update invoice_gateway_payments set receipt_no = $2 where id = $1", [gatewayPaymentId, receiptNo]);

  // Allocate to the chosen invoices, oldest due date first, never more than each still owes.
  const paidOn = istDate(paidAt);
  const invoices = (await tx.query<{ id: number; invoice_number: string; outstanding: string }>(
    `select id, invoice_number, ((amount - amount_paid) * 100)::bigint::text as outstanding
       from invoices where id = any($1::bigint[]) and status not in ('paid', 'written_off')
      order by due_date, id for update`,
    [link.invoice_ids.map(Number)],
  )).rows;
  let remaining = pay.amount;
  const allocations: Array<{ invoiceId: number; number: string; paise: number; settled: boolean }> = [];
  for (const inv of invoices) {
    if (remaining <= 0) break;
    const owed = Number(inv.outstanding);
    const paise = Math.min(remaining, owed);
    if (paise <= 0) continue;
    remaining -= paise;
    const settled = paise === owed;
    await creditInvoice(tx, { id: inv.id, paise, settled }, paidOn, { source: "gateway", ref: `${provider}:${pay.id}:${inv.id}`, gatewayPaymentId });
    allocations.push({ invoiceId: Number(inv.id), number: inv.invoice_number, paise, settled });
  }
  if (remaining > 0) {
    await tx.query("update invoice_gateway_payments set unallocated_paise = $2 where id = $1", [gatewayPaymentId, remaining]);
  }

  const linkPaid = Number((await tx.query<{ paid: string }>(
    "select coalesce(sum(amount_paise), 0)::text as paid from invoice_gateway_payments where link_id = $1",
    [link.id],
  )).rows[0]!.paid);
  await tx.query(
    "update invoice_payment_links set amount_paid_paise = $2, status = $3, updated_at = now() where id = $1",
    [link.id, linkPaid, linkPaid >= Number(link.amount) ? "paid" : "partially_paid"],
  );

  await settlePromises(tx, Number(link.seller_id), paidOn);
  // Settled invoices leave the reminder plan straight away.
  await planInvoiceReminders(tx, Number(link.seller_id));

  await appendAudit(tx, {
    actor: `gateway:${provider}`,
    action: "invoice_payment.confirmed",
    entityType: "buyer",
    entityId: Number(link.buyer_id),
    payload: {
      gatewayPaymentId, providerPaymentId: pay.id, amountPaise: pay.amount, method: pay.method ?? null,
      linkId: Number(link.id), eventId, receiptNo, allocations, unallocatedPaise: remaining,
    },
  });
  return {
    httpStatus: 200,
    outcome: "processed",
    detail: `payment ${pay.id} posted to ${allocations.length} invoice(s), receipt ${receiptNo}` +
      (remaining > 0 ? `, ₹${(remaining / 100).toFixed(2)} unallocated` : ""),
    receiptToken,
    receiptPath: `/ir/${receiptToken}`,
  };
}

export interface InvoiceReceiptView {
  language: string;
  receiptNo: string;
  sellerName: string;
  buyerName: string;
  amountPaise: number;
  unallocatedPaise: number;
  method: string | null;
  providerPaymentId: string;
  paidAt: string;
  allocations: Array<{ invoiceNumber: string; amountPaise: number; invoiceSettled: boolean }>;
}

export async function getInvoiceReceipt(db: Db, token: string): Promise<InvoiceReceiptView | null> {
  if (!/^[0-9a-f]{32}$/.test(token)) return null;
  const r = (await db.query<{ id: number; receipt_no: string; legal_name: string; name: string; language: string; amount: string; unallocated: string; method: string | null; provider_payment_id: string; paid_at: Date | string }>(
    `select g.id, g.receipt_no, s.legal_name, b.name, g.amount_paise::text as amount, g.unallocated_paise::text as unallocated,
            g.method, g.provider_payment_id, g.paid_at, b.preferred_language as language
       from invoice_gateway_payments g join buyers b on b.id = g.buyer_id join sellers s on s.id = b.seller_id
      where g.receipt_token = $1`,
    [token],
  )).rows[0];
  if (!r) return null;
  const alloc = await db.query<{ invoice_number: string; amount: string; status: string }>(
    `select i.invoice_number, (p.amount * 100)::bigint::text as amount, i.status::text as status
       from invoice_payments p join invoices i on i.id = p.invoice_id where p.gateway_payment_id = $1 order by i.due_date, i.id`,
    [r.id],
  );
  return {
    language: r.language,
    receiptNo: r.receipt_no,
    sellerName: r.legal_name,
    buyerName: r.name,
    amountPaise: Number(r.amount),
    unallocatedPaise: Number(r.unallocated),
    method: r.method,
    providerPaymentId: r.provider_payment_id,
    paidAt: new Date(r.paid_at).toISOString(),
    allocations: alloc.rows.map((a) => ({ invoiceNumber: a.invoice_number, amountPaise: Number(a.amount), invoiceSettled: a.status === "paid" })),
  };
}
