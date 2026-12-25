import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Db } from "./client";
import { postInvoiceGatewayPayment } from "./invoicePayments";

/**
 * Payments follow one rule: an invoice is never marked paid until the payment gateway confirms.
 * Nothing in the app can mark a payment as made; only a signature-verified gateway event can, or the
 * gateway's own answer when we ask it about a link (paymentCheck.ts).
 *
 * Razorpay delivers webhooks at least once and possibly out of order, so:
 * - each event id is processed once (gateway_events unique key);
 * - each gateway payment id is posted once (invoice_gateway_payments unique key), even if it arrives in two events.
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
  /** After this the link can take no money. Throws when the gateway does not confirm that. */
  cancelLink(providerLinkId: string): Promise<void>;
  /** The payments the gateway says this link has received. Absent for the mock, which confirms at once. */
  readPayments?(providerLinkId: string): Promise<GatewayPayment[]>;
  /** Whether the details in the address the buyer came back to were signed by the gateway. */
  returnedFrom?(back: { linkId: string; referenceId: string; status: string; paymentId: string; signature: string }): boolean;
}

export interface GatewayPayment { id: string; amount: number; currency?: string; status: string; method?: string; created_at?: number }

/** Razorpay Payment Links API (test or live, depending on the keys). */
export function razorpayGateway(cfg: { keyId: string; keySecret: string; webhookSecret: string; publicBaseUrl?: string }): PaymentGateway {
  const authorization = `Basic ${Buffer.from(`${cfg.keyId}:${cfg.keySecret}`).toString("base64")}`;
  return {
    name: "razorpay",
    webhookSecret: cfg.webhookSecret,
    async createLink(req) {
      const res = await fetch("https://api.razorpay.com/v1/payment_links/", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization,
        },
        signal: AbortSignal.timeout(15_000),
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
          // We send the link ourselves, under the buyer's contact rules, so Razorpay must not message the buyer.
          notify: { sms: false, email: false },
          reminder_enable: false,
          // Not the buyer's own page: its address is a key, so it is not given to Razorpay.
          ...(cfg.publicBaseUrl ? { callback_url: `${cfg.publicBaseUrl.replace(/\/$/, "")}/paid`, callback_method: "get" } : {}),
          notes: req.notes,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { id?: string; short_url?: string; error?: { description?: string } };
      if (!res.ok || !body.id || !body.short_url) {
        throw new Error(`Razorpay refused the payment link: ${body.error?.description ?? res.status}`);
      }
      return { providerLinkId: body.id, shortUrl: body.short_url };
    },
    async cancelLink(id) {
      const res = await fetch(`https://api.razorpay.com/v1/payment_links/${encodeURIComponent(id)}/cancel`, {
        method: "POST",
        headers: { authorization },
        signal: AbortSignal.timeout(8000),
      });
      const body = (await res.json().catch(() => ({}))) as { status?: string };
      if (!res.ok || body.status !== "cancelled") throw new Error(`Razorpay did not cancel the payment link: ${res.status}`);
    },
    async readPayments(id) {
      const res = await fetch(`https://api.razorpay.com/v1/payment_links/${encodeURIComponent(id)}`, {
        headers: { authorization },
        signal: AbortSignal.timeout(5000),
      });
      const body = (await res.json().catch(() => ({}))) as {
        id?: string; currency?: string;
        payments?: Array<{ payment_id: string; amount: number | string; status: string; method?: string; created_at?: number }> | null;
      };
      if (!res.ok || body.id !== id) throw new Error(`Razorpay did not return the payment link: ${res.status}`);
      return (body.payments ?? []).filter((p) => p.status === "captured").map((p) => ({
        id: p.payment_id, amount: Number(p.amount), currency: body.currency, status: p.status, method: p.method, created_at: p.created_at,
      }));
    },
    returnedFrom: (b) => signatureMatches([b.linkId, b.referenceId, b.status, b.paymentId].join("|"), b.signature, cfg.keySecret),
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
    async cancelLink() {}, // the mock checkout reads the link's status from our own table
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

export class PaymentError extends Error {}

// ---------- webhooks: the only way a payment is confirmed ----------

export interface WebhookResult {
  httpStatus: 200 | 400;
  outcome: "processed" | "duplicate_event" | "duplicate_payment" | "ignored" | "rejected";
  detail: string;
  receiptToken?: string;
  /** Public path of the receipt page: /ir/<token>. */
  receiptPath?: string;
}

interface RazorpayEvent {
  event?: string;
  /** Set when we asked the gateway instead of being told. */
  source?: "asked";
  payload?: {
    payment_link?: { entity?: { id?: string; amount?: number; status?: string } };
    payment?: { entity?: Partial<GatewayPayment> };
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
  return recordGatewayEvent(db, gateway, event, headers.eventId || `body:${signWebhook(rawBody, "event-id")}`, rawBody);
}

/** Records an event known to come from the gateway, and posts its payment. Never call this with an unverified one. */
export async function recordGatewayEvent(db: Db, gateway: PaymentGateway, event: RazorpayEvent, eventId: string, rawBody = JSON.stringify(event)): Promise<WebhookResult> {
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
    const invoice = await postInvoiceGatewayPayment(
      tx, gateway.name, linkEntity.id, { id: pay.id, amount: pay.amount, method: pay.method, createdAt: pay.created_at },
      gatewayEventId, eventId,
    );
    return finish(invoice ?? { httpStatus: 200, outcome: "ignored", detail: `unknown payment link ${linkEntity.id}` });
  });
}

/**
 * Mock checkout: builds the same event Razorpay would send for a paid link, signs it with the
 * gateway's secret and runs it through the normal webhook handler. Returns the signed request so a
 * demo can replay it to show that duplicates are not posted twice.
 */
export async function simulateMockPayment(db: Db, gateway: PaymentGateway, providerLinkId: string, now = new Date()) {
  if (gateway.name !== "mock") throw new PaymentError("simulated payments are only for the mock gateway");
  const l = await mockLinkState(db, providerLinkId);
  if (!l) throw new PaymentError("unknown payment link");
  if (l.status === "cancelled") throw new PaymentError("This payment link was cancelled. Open the payment page again.");
  const amount = Number(l.amount);
  const rawBody = JSON.stringify({
    entity: "event",
    account_id: "acc_mock",
    event: "payment_link.paid",
    contains: ["payment_link", "order", "payment"],
    created_at: Math.floor(now.getTime() / 1000),
    payload: {
      payment_link: { entity: { id: providerLinkId, amount, amount_paid: amount, status: "paid", currency: "INR" } },
      payment: {
        entity: {
          id: `pay_mock_${randomBytes(7).toString("hex")}`, amount, currency: "INR", status: "captured", captured: true,
          method: "upi", created_at: Math.floor(now.getTime() / 1000),
        },
      },
    },
  });
  const headers = { signature: signWebhook(rawBody, gateway.webhookSecret), eventId: `evt_mock_${randomBytes(7).toString("hex")}` };
  const result = await handleGatewayWebhook(db, gateway, rawBody, headers);
  return { result, rawBody, headers };
}

/** Amount and status of a mock invoice payment link. */
export async function mockLinkState(db: Db, providerLinkId: string) {
  const r = await db.query<{ amount: string; status: string }>(
    `select amount_paise::text as amount, status::text as status from invoice_payment_links
      where provider = 'mock' and provider_link_id = $1`,
    [providerLinkId],
  );
  return r.rows[0] ?? null;
}
