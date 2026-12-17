import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { appendAudit } from "./audit";
import type { Db } from "./client";
import { checkPromisesTx } from "./promises";
import { postInvoiceGatewayPayment } from "./invoicePayments";

/**
 * Payments follow one rule from the PS: a case is never paid or closed until the payment gateway
 * confirms. Nothing in the app can mark a payment as made; only a signature-verified gateway event can.
 *
 * Razorpay delivers webhooks at least once and possibly out of order, so:
 * - each event id is processed once (gateway_events unique key);
 * - each gateway payment id is posted once (payments unique key), even if it arrives in two events.
 */

export interface CreateLinkRequest {
  referenceId: string;
  amountPaise: number;
  description: string;
  customer: { name: string; contact?: string; email?: string };
  expireBy: Date;
  notes: Record<string, string>;
}

export interface PaymentGateway {
  name: "razorpay" | "mock";
  webhookSecret: string;
  createLink(req: CreateLinkRequest): Promise<{ providerLinkId: string; shortUrl: string }>;
}

/** Razorpay Payment Links API (test or live, depending on the keys). */
export function razorpayGateway(cfg: { keyId: string; keySecret: string; webhookSecret: string }): PaymentGateway {
  return {
    name: "razorpay",
    webhookSecret: cfg.webhookSecret,
    async createLink(req) {
      const res = await fetch("https://api.razorpay.com/v1/payment_links/", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Basic ${Buffer.from(`${cfg.keyId}:${cfg.keySecret}`).toString("base64")}`,
        },
        body: JSON.stringify({
          amount: req.amountPaise,
          currency: "INR",
          accept_partial: false,
          reference_id: req.referenceId,
          description: req.description,
          customer: {
            name: req.customer.name,
            ...(req.customer.contact ? { contact: req.customer.contact } : {}),
            ...(req.customer.email ? { email: req.customer.email } : {}),
          },
          expire_by: Math.floor(req.expireBy.getTime() / 1000),
          // We send the link ourselves through the Compliance Gate, so Razorpay must not message the borrower.
          notify: { sms: false, email: false },
          reminder_enable: false,
          notes: req.notes,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { id?: string; short_url?: string; error?: { description?: string } };
      if (!res.ok || !body.id || !body.short_url) {
        throw new Error(`Razorpay refused the payment link: ${body.error?.description ?? res.status}`);
      }
      return { providerLinkId: body.id, shortUrl: body.short_url };
    },
  };
}

/**
 * Free stand-in for demos without a gateway account. It produces Razorpay-shaped, signed webhook events,
 * so the exact same verification and posting code runs as with the real gateway.
 */
export function mockGateway(cfg: { publicBaseUrl: string; webhookSecret?: string }): PaymentGateway {
  return {
    name: "mock",
    webhookSecret: cfg.webhookSecret ?? randomBytes(32).toString("hex"),
    async createLink() {
      const providerLinkId = `plink_mock_${randomBytes(7).toString("hex")}`;
      return { providerLinkId, shortUrl: `${cfg.publicBaseUrl.replace(/\/$/, "")}/pay/mock/${providerLinkId}` };
    },
  };
}

export function signWebhook(rawBody: string, secret: string): string {
  return createHmac("sha256", secret).update(rawBody).digest("hex");
}

function signatureMatches(rawBody: string, signature: string | undefined, secret: string): boolean {
  if (!signature || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const expected = Buffer.from(signWebhook(rawBody, secret), "hex");
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

// ---------- payment links ----------

export class PaymentError extends Error {}

export interface PaymentLinkView {
  id: number;
  caseId: number;
  provider: string;
  shortUrl: string | null;
  amountPaise: number;
  amountPaidPaise: number;
  status: string;
  createdAt: string;
  expiresAt: string;
}

export async function createPaymentLink(
  db: Db,
  gateway: PaymentGateway,
  input: { caseId: number; amountPaise: number; actor: string; validMinutes?: number },
): Promise<PaymentLinkView> {
  if (!Number.isInteger(input.amountPaise) || input.amountPaise < 100) throw new PaymentError("amount must be at least ₹1");
  const c = await db.query<Record<string, unknown>>(
    `select c.status::text as status, la.account_number, la.overdue_amount::text as overdue, la.outstanding_principal::text as principal,
            b.full_name, b.phone, b.email
       from cases c join loan_accounts la on la.id = c.loan_account_id join borrowers b on b.id = la.borrower_id
      where c.id = $1`,
    [input.caseId],
  );
  const row = c.rows[0];
  if (!row) throw new PaymentError(`case ${input.caseId} not found`);
  if (row.status === "paid" || row.status === "closed") throw new PaymentError(`case is already ${row.status}`);
  const maxPaise = Math.round((Number(row.overdue) + Number(row.principal)) * 100);
  if (input.amountPaise > maxPaise) throw new PaymentError("amount is more than the total due on this loan");

  const referenceId = `RNM${input.caseId}-${randomBytes(5).toString("hex")}`; // <= 40 chars, unique
  // Razorpay needs expire_by at least 15 minutes ahead; default 3 days.
  const expiresAt = new Date(Date.now() + Math.max(20, input.validMinutes ?? 3 * 24 * 60) * 60_000);
  const inserted = await db.query<{ id: number }>(
    `insert into payment_links (case_id, provider, reference_id, amount_paise, created_by, expires_at)
     values ($1, $2, $3, $4, $5, $6) returning id`,
    [input.caseId, gateway.name, referenceId, input.amountPaise, input.actor, expiresAt.toISOString()],
  );
  const linkId = Number(inserted.rows[0]!.id);

  // The gateway call happens outside any transaction; if it fails the link stays without a URL and is cancelled.
  let created: { providerLinkId: string; shortUrl: string };
  try {
    const contact = String(row.phone);
    created = await gateway.createLink({
      referenceId,
      amountPaise: input.amountPaise,
      description: `EMI repayment for loan ${String(row.account_number)}`,
      customer: {
        name: String(row.full_name),
        // Demo data uses deliberately invalid numbers (+910...), which a real gateway would reject.
        ...(/^\+91[6-9]\d{9}$/.test(contact) ? { contact } : {}),
        ...(row.email ? { email: String(row.email) } : {}),
      },
      expireBy: expiresAt,
      notes: { case_id: String(input.caseId), loan_account: String(row.account_number) },
    });
  } catch (e) {
    await db.query("update payment_links set status = 'cancelled', updated_at = now() where id = $1", [linkId]);
    throw e;
  }

  return db.transaction(async (tx) => {
    const r = await tx.query<Record<string, unknown>>(
      `update payment_links set provider_link_id = $2, short_url = $3, updated_at = now() where id = $1
       returning id, case_id, provider, short_url, amount_paise::text, amount_paid_paise::text, status::text, created_at, expires_at`,
      [linkId, created.providerLinkId, created.shortUrl],
    );
    await appendAudit(tx, {
      actor: input.actor,
      action: "payment_link.created",
      entityType: "case",
      entityId: input.caseId,
      payload: { paymentLinkId: linkId, provider: gateway.name, providerLinkId: created.providerLinkId, amountPaise: input.amountPaise },
    });
    return toLinkView(r.rows[0]!);
  });
}

function toLinkView(r: Record<string, unknown>): PaymentLinkView {
  const iso = (v: unknown) => (v instanceof Date ? v : new Date(String(v))).toISOString();
  return {
    id: Number(r.id),
    caseId: Number(r.case_id),
    provider: String(r.provider),
    shortUrl: r.short_url === null ? null : String(r.short_url),
    amountPaise: Number(r.amount_paise),
    amountPaidPaise: Number(r.amount_paid_paise),
    status: String(r.status),
    createdAt: iso(r.created_at),
    expiresAt: iso(r.expires_at),
  };
}

export async function getPaymentLinks(db: Db, caseId: number): Promise<PaymentLinkView[]> {
  const r = await db.query<Record<string, unknown>>(
    `select id, case_id, provider, short_url, amount_paise::text, amount_paid_paise::text, status::text, created_at, expires_at
       from payment_links where case_id = $1 and provider_link_id is not null order by created_at desc`,
    [caseId],
  );
  return r.rows.map(toLinkView);
}

// ---------- webhooks: the only way a payment is confirmed ----------

export interface WebhookResult {
  httpStatus: 200 | 400;
  outcome: "processed" | "duplicate_event" | "duplicate_payment" | "ignored" | "rejected";
  detail: string;
  caseId?: number;
  receiptToken?: string;
  /** Public path of the receipt page: /r/<token> for a loan payment, /ir/<token> for invoices. */
  receiptPath?: string;
  casePaid?: boolean;
}

interface RazorpayEvent {
  event?: string;
  payload?: {
    payment_link?: { entity?: { id?: string; amount?: number; status?: string } };
    payment?: { entity?: { id?: string; amount?: number; currency?: string; status?: string; method?: string; created_at?: number } };
  };
}

export async function handleGatewayWebhook(
  db: Db,
  gateway: PaymentGateway,
  rawBody: string,
  headers: { signature?: string; eventId?: string },
): Promise<WebhookResult> {
  if (!signatureMatches(rawBody, headers.signature, gateway.webhookSecret)) {
    await db.query(
      `insert into gateway_events (provider, event_id, signature_valid, outcome) values ($1, $2, false, 'rejected')`,
      [gateway.name, `invalid:${randomBytes(12).toString("hex")}`], // never occupies a real event id
    );
    return { httpStatus: 400, outcome: "rejected", detail: "signature does not match" };
  }
  let event: RazorpayEvent;
  try {
    event = JSON.parse(rawBody) as RazorpayEvent;
  } catch {
    return { httpStatus: 400, outcome: "rejected", detail: "body is not JSON" };
  }
  const eventId = headers.eventId || `body:${signWebhook(rawBody, "event-id")}`;

  return db.transaction(async (tx) => {
    const ev = await tx.query<{ id: number }>(
      `insert into gateway_events (provider, event_id, event_type, signature_valid, outcome, payload)
       values ($1, $2, $3, true, 'processing', $4) on conflict (provider, event_id) do nothing returning id`,
      [gateway.name, eventId, event.event ?? null, rawBody],
    );
    if (!ev.rows[0]) return { httpStatus: 200, outcome: "duplicate_event", detail: `event ${eventId} already received` } as WebhookResult;
    const gatewayEventId = Number(ev.rows[0].id);
    const finish = async (r: WebhookResult) => {
      await tx.query("update gateway_events set outcome = $2 where id = $1", [gatewayEventId, r.outcome]);
      return r;
    };

    if (event.event !== "payment_link.paid" && event.event !== "payment_link.partially_paid") {
      return finish({ httpStatus: 200, outcome: "ignored", detail: `event type ${event.event ?? "unknown"} not used` });
    }
    const linkEntity = event.payload?.payment_link?.entity;
    const pay = event.payload?.payment?.entity;
    if (!linkEntity?.id || !pay?.id || !pay.amount) {
      return finish({ httpStatus: 200, outcome: "ignored", detail: "event has no payment link or payment" });
    }
    if (pay.status !== "captured" || (pay.currency && pay.currency !== "INR")) {
      return finish({ httpStatus: 200, outcome: "ignored", detail: `payment ${pay.id} not captured in INR` });
    }
    const link = await tx.query<Record<string, unknown>>(
      "select id, case_id, amount_paise::text as amount from payment_links where provider = $1 and provider_link_id = $2 for update",
      [gateway.name, linkEntity.id],
    );
    const l = link.rows[0];
    if (!l) {
      // Not a loan link: it may be an MSME invoice link (M10), which follows the same rules.
      const invoice = await postInvoiceGatewayPayment(
        tx, gateway.name, linkEntity.id, { id: pay.id, amount: pay.amount, method: pay.method, createdAt: pay.created_at },
        gatewayEventId, eventId,
      );
      return finish(invoice ?? { httpStatus: 200, outcome: "ignored", detail: `unknown payment link ${linkEntity.id}` });
    }
    const caseId = Number(l.case_id);

    const paidAt = pay.created_at ? new Date(pay.created_at * 1000) : new Date();
    const inserted = await tx.query<{ id: number }>(
      `insert into payments (case_id, payment_link_id, provider, provider_payment_id, amount_paise, method, paid_at, gateway_event_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict (provider, provider_payment_id) do nothing returning id`,
      [caseId, l.id, gateway.name, pay.id, pay.amount, pay.method ?? null, paidAt.toISOString(), gatewayEventId],
    );
    if (!inserted.rows[0]) {
      return finish({ httpStatus: 200, outcome: "duplicate_payment", detail: `payment ${pay.id} already posted`, caseId });
    }
    const paymentId = Number(inserted.rows[0].id);

    // Link status from what was actually confirmed.
    const linkPaid = await tx.query<{ paid: string }>(
      "select coalesce(sum(amount_paise), 0)::text as paid from payments where payment_link_id = $1",
      [l.id],
    );
    const paidPaise = Number(linkPaid.rows[0]!.paid);
    await tx.query(
      `update payment_links set amount_paid_paise = $2, status = $3, updated_at = now() where id = $1`,
      [l.id, paidPaise, paidPaise >= Number(l.amount) ? "paid" : "partially_paid"],
    );

    const receiptNo = `RNM-${istYear(paidAt)}-${String(paymentId).padStart(6, "0")}`;
    const token = randomBytes(16).toString("hex");
    await tx.query("insert into receipts (payment_id, receipt_no, token) values ($1, $2, $3)", [paymentId, receiptNo, token]);

    // The case is paid when confirmed payments since it opened cover the overdue amount.
    const due = await tx.query<{ overdue: string; paid: string; status: string }>(
      `select (la.overdue_amount * 100)::bigint::text as overdue, c.status::text as status,
              (select coalesce(sum(p.amount_paise), 0) from payments p where p.case_id = c.id and p.paid_at >= c.opened_at - interval '1 day')::text as paid
         from cases c join loan_accounts la on la.id = c.loan_account_id where c.id = $1 for update of c`,
      [caseId],
    );
    const d = due.rows[0]!;
    const casePaid = Number(d.paid) >= Number(d.overdue) && d.status !== "paid" && d.status !== "closed";
    if (casePaid) {
      await tx.query("update cases set status = 'paid', updated_at = now(), version = version + 1 where id = $1", [caseId]);
    }

    // A confirmed payment may settle an open promise to pay straight away.
    await checkPromisesTx(tx, new Date(), caseId);

    await appendAudit(tx, {
      actor: `gateway:${gateway.name}`,
      action: "payment.confirmed",
      entityType: "case",
      entityId: caseId,
      payload: {
        paymentId, providerPaymentId: pay.id, amountPaise: pay.amount, method: pay.method ?? null,
        paymentLinkId: Number(l.id), eventId, receiptNo, casePaid,
      },
    });
    return finish({ httpStatus: 200, outcome: "processed", detail: `payment ${pay.id} posted, receipt ${receiptNo}`, caseId, receiptToken: token, receiptPath: `/r/${token}`, casePaid });
  });
}

const istYear = (d: Date) => new Date(d.getTime() + 330 * 60_000).getUTCFullYear();

/**
 * Mock checkout: builds the same event Razorpay would send for a paid link, signs it with the
 * gateway's secret and runs it through the normal webhook handler. Returns the signed request so a
 * demo can replay it to show that duplicates are not posted twice.
 */
export async function simulateMockPayment(db: Db, gateway: PaymentGateway, providerLinkId: string) {
  if (gateway.name !== "mock") throw new PaymentError("simulated payments are only for the mock gateway");
  const l = await mockLinkState(db, providerLinkId);
  if (!l) throw new PaymentError("unknown payment link");
  const amount = Number(l.amount);
  const rawBody = JSON.stringify({
    entity: "event",
    account_id: "acc_mock",
    event: "payment_link.paid",
    contains: ["payment_link", "order", "payment"],
    created_at: Math.floor(Date.now() / 1000),
    payload: {
      payment_link: { entity: { id: providerLinkId, amount, amount_paid: amount, status: "paid", currency: "INR" } },
      payment: {
        entity: {
          id: `pay_mock_${randomBytes(7).toString("hex")}`, amount, currency: "INR", status: "captured", captured: true,
          method: "upi", created_at: Math.floor(Date.now() / 1000),
        },
      },
    },
  });
  const headers = { signature: signWebhook(rawBody, gateway.webhookSecret), eventId: `evt_mock_${randomBytes(7).toString("hex")}` };
  const result = await handleGatewayWebhook(db, gateway, rawBody, headers);
  return { result, rawBody, headers };
}

/** Amount and status of a mock link, whether it is a loan link (M5) or an invoice link (M10). */
export async function mockLinkState(db: Db, providerLinkId: string) {
  const r = await db.query<{ amount: string; status: string; kind: "loan" | "invoice" }>(
    `select amount_paise::text as amount, status::text as status, 'loan' as kind from payment_links
      where provider = 'mock' and provider_link_id = $1
     union all
     select amount_paise::text, status::text, 'invoice' from invoice_payment_links
      where provider = 'mock' and provider_link_id = $1`,
    [providerLinkId],
  );
  return r.rows[0] ?? null;
}

// ---------- receipts ----------

export interface ReceiptView {
  receiptNo: string;
  issuedAt: string;
  amountPaise: number;
  method: string | null;
  providerPaymentId: string;
  paidAt: string;
  borrowerName: string;
  loanAccountMasked: string;
}

export async function getReceipt(db: Db, token: string): Promise<ReceiptView | null> {
  if (!/^[0-9a-f]{32}$/.test(token)) return null;
  const r = await db.query<Record<string, unknown>>(
    `select r.receipt_no, r.issued_at, p.amount_paise::text as amount, p.method, p.provider_payment_id, p.paid_at,
            b.full_name, la.account_number
       from receipts r join payments p on p.id = r.payment_id join cases c on c.id = p.case_id
       join loan_accounts la on la.id = c.loan_account_id join borrowers b on b.id = la.borrower_id
      where r.token = $1`,
    [token],
  );
  const x = r.rows[0];
  if (!x) return null;
  const iso = (v: unknown) => (v instanceof Date ? v : new Date(String(v))).toISOString();
  const acct = String(x.account_number);
  return {
    receiptNo: String(x.receipt_no),
    issuedAt: iso(x.issued_at),
    amountPaise: Number(x.amount),
    method: x.method === null ? null : String(x.method),
    providerPaymentId: String(x.provider_payment_id),
    paidAt: iso(x.paid_at),
    borrowerName: String(x.full_name),
    loanAccountMasked: `••••${acct.slice(-4)}`,
  };
}

export async function getCaseReceipts(db: Db, caseId: number) {
  const r = await db.query<{ receipt_no: string; token: string; amount: string; paid_at: unknown }>(
    `select r.receipt_no, r.token, p.amount_paise::text as amount, p.paid_at
       from receipts r join payments p on p.id = r.payment_id where p.case_id = $1 order by p.paid_at desc`,
    [caseId],
  );
  return r.rows.map((x) => ({
    receiptNo: x.receipt_no,
    token: x.token,
    amountPaise: Number(x.amount),
    paidAt: (x.paid_at instanceof Date ? x.paid_at : new Date(String(x.paid_at))).toISOString(),
  }));
}
