import { readFileSync } from "node:fs";
import { registerMonitor, type createMonitor } from "./monitor";
import { schedulerHealthy, registerScheduler, type createScheduler } from "./scheduler";
import { registerBooks, type ZohoBooks } from "./books";
import type { TwilioVoice } from "./twilioVoice";
import { registerEmailReports } from "./email";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { paymentSign, registerBuyerHistory } from "./buyerHistory";
import type { AskAi } from "./askAi";
import type { Speech } from "./sarvam";
import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import { istDate, parseLooseAmount } from "@rinmukti/core";
import {
  checkBuyerPayments,
  createInvoicePaymentLink,
  ForbiddenError,
  getBuyerPage,
  getInvoiceReceipt,
  handleGatewayWebhook,
  reportDispute,
  proposePlan,
  answerPlan,
  MAX_INSTALLMENTS,
  makePromise,
  mockLinkState,
  NotFoundError,
  getSignedRecord,
  sendPaymentProof,
  PaymentError,
  receiptAfterReturn,
  recordLinkOpened,
  RuleError,
  signWebhook,
  simulateMockPayment,
  readStopLink,
  stopRemindersByLink,
  type AlertSender,
  type EmailSender,
  type Db,
  type PaymentGateway,
} from "@rinmukti/db";
import { registerOwnerRoutes } from "./ownerRoutes";
import { signedRecordPage, buyerPage, invoiceReceiptPage, mockCheckoutPage, notFoundPage, readerOf, stopPage, unconfirmedPage } from "./pages";

export interface ApiOptions {
  db: Db;
  /** HMAC secret for owner sign-in tokens. Must be at least 32 bytes. */
  authSecret: Uint8Array;
  tokenTtl?: string;
  /** Payment gateway: Razorpay (test/live keys) or the built-in mock. */
  gateway: PaymentGateway;
  /** Address buyers use to reach this server (links in reminder messages). */
  publicBaseUrl?: string;
  /** Largest invoice file an owner may upload, in bytes. */
  maxUploadBytes?: number;
  /** Lets an independent checker ask for a health check and acknowledge incidents. */
  monitor?: { secret: string; run: ReturnType<typeof createMonitor> };
  scheduler?: { reminders?: boolean; secret: string; tick: ReturnType<typeof createScheduler> };
  /** Server settings, read only to report which integrations are set up. */
  env?: NodeJS.ProcessEnv;
  /** Whether anyone may register a new business. Off unless set. */
  registration?: boolean;
  voice?: TwilioVoice;
  /** Reads Zoho Books for businesses that connected it. */
  zoho?: ZohoBooks;
  /** Phone alerts for people who turned them on. */
  alerts?: AlertSender;
  /** Sends reminders by email for businesses that turned it on. */
  email?: EmailSender;
  emailWebhookSecret?: string;
  askAi?: AskAi;
  /** Questions by voice, and in Hindi or Gujarati (M87). */
  speech?: Speech;
  now?: () => Date;
}

export function createApp(opts: ApiOptions) {
  const { db, authSecret } = opts;
  if (authSecret.length < 32) throw new Error("authSecret must be at least 32 bytes");
  const now = opts.now ?? (() => new Date());
  const app = new Hono();

  app.use("*", cors());
  app.onError((err, c) => {
    if (err instanceof z.ZodError) return c.json({ error: "invalid_request", issues: err.issues }, 400);
    if (err instanceof ForbiddenError) return c.json({ error: "forbidden", message: err.message }, 403);
    if (err instanceof NotFoundError) return c.json({ error: "not_found", message: err.message }, 404);
    if (err instanceof PaymentError) return c.json({ error: "payment_error", message: err.message }, 422);
    if (err instanceof RuleError) return c.json({ error: "rule", message: err.message }, 409);
    if (err instanceof HTTPException) return err.getResponse(); // such as a body over its limit
    console.error(err);
    return c.json({ error: "server_error" }, 500);
  });

  if (opts.monitor) registerMonitor(app, db, opts.monitor.secret, opts.monitor.run);
  if (opts.scheduler) registerScheduler(app, opts.scheduler.secret, opts.scheduler.tick);
  opts.voice?.register(app);
  if (opts.emailWebhookSecret) registerEmailReports(app, db, opts.emailWebhookSecret, now);
  registerOwnerRoutes(app, { db, email: opts.email, gateway: opts.gateway, env: opts.env, registration: opts.registration, voice: opts.voice, zoho: opts.zoho, alerts: opts.alerts, askAi: opts.askAi, speech: opts.speech, authSecret, tokenTtl: opts.tokenTtl, now, publicBaseUrl: opts.publicBaseUrl ?? "http://localhost:8787", maxUploadBytes: opts.maxUploadBytes });

  app.get("/health", (c) => c.json({ ok: true, time: now().toISOString() }));

  // External scheduling is optional. Expose only aggregate readiness, never job details.
  if (opts.scheduler) {
    const reminders = opts.scheduler.reminders ?? true;
    app.get("/health/scheduler", async c => {
      c.header("Cache-Control", "no-store");
      const ok = await schedulerHealthy(db, reminders).catch(() => false);
      return c.json({ ok }, ok ? 200 : 503);
    });
  }

  app.get("/ready", async (c) => {
    c.header("Cache-Control", "no-store");
    try {
      await db.query("select 1 from schema_migrations limit 1");
      return c.json({ ok: true });
    } catch {
      return c.json({ ok: false }, 503);
    }
  });

  // ---------- gateway webhook: how a payment gets confirmed, unless we ask first (paymentCheck.ts) ----------
  app.post("/webhooks/razorpay", async (c) => {
    if (opts.gateway.name !== "razorpay") return c.json({ error: "razorpay is not configured" }, 404);
    const raw = await c.req.text(); // the signature covers the exact raw body
    const r = await handleGatewayWebhook(db, opts.gateway, raw, {
      signature: c.req.header("x-razorpay-signature"),
      eventId: c.req.header("x-razorpay-event-id"),
    });
    return c.json({ outcome: r.outcome }, r.httpStatus);
  });

  // The two pictures on the buyer's pages. Read once: they are small and never change while the server runs.
  for (const name of ["gap", "whole"]) {
    const picture = readFileSync(new URL(`./art/${name}.webp`, import.meta.url));
    app.get(`/art/${name}.webp`, (c) => c.body(picture, 200, { "Content-Type": "image/webp", "Cache-Control": "public, max-age=2592000" }));
  }

  // ---------- invoice payments: the page behind every reminder link ----------
  // The address is the key to the page, so it is not passed on to a payment site, kept in a shared cache or indexed.
  for (const path of ["/b/*", "/ir/*", "/v/*", "/paid"]) app.use(path, async (c, next) => {
    await next();
    c.header("Referrer-Policy", "no-referrer");
    c.header("Cache-Control", "private, no-store");
    c.header("X-Robots-Tag", "noindex");
  });
  /** The payment page's own address, also when a form on it was refused. */
  const buyerReader = (c: Context, language: string) => readerOf(c, language, `/b/${encodeURIComponent(c.req.param("token")!)}`);
  app.get("/b/:token", async (c) => {
    const token = c.req.param("token");
    await checkBuyerPayments(db, opts.gateway, token);
    const v = await getBuyerPage(db, token, now());
    if (!v) return c.html(notFoundPage(readerOf(c), "Payment page not found"), 404);
    await recordLinkOpened(db, token, now()); // the buyer responded to the reminder
    return c.html(buyerPage(buyerReader(c, v.language), token, v, istDate(now())));
  });

  // Opening the page changes nothing, because mail scanners open every link. Only the button stops reminders,
  // or the mail app's own unsubscribe button, which posts to the same address.
  app.get("/stop/:token", async (c) => {
    const link = await readStopLink(db, c.req.param("token"));
    return link ? c.html(stopPage(readerOf(c, link.language), c.req.param("token"), link.seller, false)) : c.html(notFoundPage(readerOf(c), "Link not found"), 404);
  });
  app.post("/stop/:token", async (c) => {
    const link = await readStopLink(db, c.req.param("token"));
    const seller = await stopRemindersByLink(db, c.req.param("token"), now());
    return seller ? c.html(stopPage(readerOf(c, link?.language), c.req.param("token"), seller, true)) : c.html(notFoundPage(readerOf(c), "Link not found"), 404);
  });

  registerBooks(app, { db, now, maxBytes: opts.maxUploadBytes ?? 5_000_000 });
  registerBuyerHistory(app, { db, authSecret, now, email: opts.email, publicBaseUrl: opts.publicBaseUrl ?? "http://localhost:8787" });

  app.post("/b/:token/pay", async (c) => {
    const token = c.req.param("token");
    const form = await c.req.parseBody({ all: true });
    const picked = ([] as unknown[]).concat(form.invoice ?? []).map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0);
    await checkBuyerPayments(db, opts.gateway, token); // paid already: do not offer to charge again
    try {
      const installment = form.plan === undefined ? undefined : {
        plan: Number(form.plan), step: Number(form.step), remaining: Number(form.remaining)
      };
      const link = await createInvoicePaymentLink(db, opts.gateway, token, form.all ? "all" : picked, now(), installment);
      return c.redirect(link.shortUrl, 303);
    } catch (e) {
      if (!(e instanceof PaymentError)) throw e;
      const v = await getBuyerPage(db, token, now());
      if (!v) return c.html(notFoundPage(readerOf(c), "Payment page not found"), 404);
      const msg = e.message === "nothing to pay" ? "Choose at least one invoice to pay." : e.message;
      return c.html(buyerPage(buyerReader(c, v.language), token, v, istDate(now()), msg), 400);
    }
  });

  app.post("/b/:token/dispute", async (c) => {
    const token = c.req.param("token");
    const form = await c.req.parseBody();
    const page = await getBuyerPage(db, token, now());
    if (!page) return c.html(notFoundPage(readerOf(c), "Payment page not found"), 404);
    try {
      await reportDispute(db, token, Number(form.invoice), String(form.reason ?? ""), String(form.details ?? ""), now());
      return c.redirect(`/b/${encodeURIComponent(token)}#disputes`, 303);
    } catch (e) {
      if (!(e instanceof RuleError)) throw e;
      return c.html(buyerPage(buyerReader(c, page.language), token, page, istDate(now()), e.message), 400);
    }
  });

  app.post("/b/:token/installments", async (c) => {
    const token = c.req.param("token");
    const form = await c.req.parseBody();
    const page = await getBuyerPage(db, token, now());
    if (!page) return c.html(notFoundPage(readerOf(c), "Payment page not found"), 404);
    const entries = Array.from({ length: MAX_INSTALLMENTS }, (_, n) => n + 1).map(k => ({
      date: String(form[`date${k}`] ?? ""), amount: String(form[`amount${k}`] ?? "").trim()
    })).filter(s => s.date || s.amount);
    try {
      const invoice = Number(form.invoice);
      if (!Number.isSafeInteger(invoice) || invoice <= 0) throw new RuleError("Choose an invoice.");
      await proposePlan(db, token, invoice, entries.map(s => s.date), entries.map(s => s.amount), now());
      return c.redirect(`/b/${encodeURIComponent(token)}`, 303);
    } catch (e) {
      if (!(e instanceof RuleError)) throw e;
      return c.html(buyerPage(buyerReader(c, page.language), token, page, istDate(now()), e.message), 400);
    }
  });

  // The buyer's answer to a plan the business offered.
  app.post("/b/:token/installments/:id", async (c) => {
    const token = c.req.param("token");
    const form = await c.req.parseBody();
    const page = await getBuyerPage(db, token, now());
    if (!page) return c.html(notFoundPage(readerOf(c), "Payment page not found"), 404);
    try {
      const id = Number(c.req.param("id"));
      if (!Number.isSafeInteger(id) || id <= 0 || (form.answer !== "yes" && form.answer !== "no")) throw new RuleError("This request is unavailable or already reviewed.");
      await answerPlan(db, token, id, form.answer === "yes", now());
      return c.redirect(`/b/${encodeURIComponent(token)}#plans`, 303);
    } catch (e) {
      if (!(e instanceof RuleError)) throw e;
      return c.html(buyerPage(buyerReader(c, page.language), token, page, istDate(now()), e.message), 400);
    }
  });

  // Proof of a payment made outside this page. The balance stays until the business has seen the money.
  const maxProof = opts.maxUploadBytes ?? 5_000_000;
  const proofError = async (c: Context, message: string) => {
    const token = c.req.param("token")!;
    const v = await getBuyerPage(db, token, now());
    return v ? c.html(buyerPage(buyerReader(c, v.language), token, v, istDate(now()), message), 400) : c.html(notFoundPage(readerOf(c), "Payment page not found"), 404);
  };
  app.post("/b/:token/proof", bodyLimit({ maxSize: maxProof + 16_384, onError: (c) => proofError(c, "This file is too large. Send a screenshot or a smaller photo.") }), async (c) => {
    const token = c.req.param("token");
    const form = await c.req.parseBody({ all: true });
    const text = (k: string) => (typeof form[k] === "string" ? form[k] : "");
    const bills = ([] as unknown[]).concat(form.invoice ?? []).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0);
    try {
      await sendPaymentProof(db, token, {
        bills, method: form.method === "cash" ? "cash" : "bank", paise: Math.round((parseLooseAmount(text("amount")) ?? 0) * 100), paidOn: text("date"), reference: text("reference"),
        file: form.file instanceof File ? Buffer.from(await form.file.arrayBuffer()) : Buffer.alloc(0),
      }, now());
      return c.redirect(`/b/${encodeURIComponent(token)}#proofs`, 303);
    } catch (e) {
      if (e instanceof RuleError || e instanceof NotFoundError) return proofError(c, e.message);
      throw e;
    }
  });

  // The buyer cannot pay today and gives a date. Due dates and terms stay as they are.
  app.post("/b/:token/promise", async (c) => {
    const token = c.req.param("token");
    const form = await c.req.parseBody({ all: true });
    const picked = ([] as unknown[]).concat(form.invoice ?? []).map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0);
    const v = await getBuyerPage(db, token, now());
    if (!v) return c.html(notFoundPage(readerOf(c), "Payment page not found"), 404);
    try {
      await makePromise(db, token, picked, typeof form.date === "string" ? form.date : "", now());
      return c.redirect(`/b/${encodeURIComponent(token)}`, 303);
    } catch (e) {
      if (!(e instanceof RuleError)) throw e;
      return c.html(buyerPage(buyerReader(c, v.language), token, v, istDate(now()), e.message), 400);
    }
  });

  // Where the payment site sends the buyer afterwards. The address proves nothing by itself: it must carry the
  // gateway's signature, and the money is still only recorded from what the gateway answers.
  app.get("/paid", async (c) => {
    const q = (name: string) => c.req.query(`razorpay_${name}`) ?? "";
    const back = {
      linkId: q("payment_link_id"), referenceId: q("payment_link_reference_id"), status: q("payment_link_status"),
      paymentId: q("payment_id"), signature: q("signature"),
    };
    if (!opts.gateway.returnedFrom?.(back)) return c.html(notFoundPage(readerOf(c), "Payment not found"), 404);
    const receipt = await receiptAfterReturn(db, opts.gateway, back.linkId, back.paymentId);
    return receipt ? c.redirect(`/ir/${receipt}`, 303) : c.html(unconfirmedPage(readerOf(c)));
  });

  // The signed record of a payment the business verified. Its address is the signature.
  app.get("/v/:signature", async (c) => {
    const r = await getSignedRecord(db, c.req.param("signature"), paymentSign(authSecret));
    return r ? c.html(signedRecordPage(readerOf(c, r.language), r)) : c.html(notFoundPage(readerOf(c), "Payment not found"), 404);
  });

  app.get("/ir/:token", async (c) => {
    const r = await getInvoiceReceipt(db, c.req.param("token"));
    return r ? c.html(invoiceReceiptPage(readerOf(c, r.language), r)) : c.html(notFoundPage(readerOf(c), "Receipt not found"), 404);
  });

  // ---------- mock checkout (only when no real gateway is configured) ----------
  if (opts.gateway.name === "mock") {
    const lastEvent = new Map<string, { rawBody: string; eventId: string }>();
    const linkState = (linkId: string) => mockLinkState(db, linkId);

    app.get("/pay/mock/:linkId", async (c) => {
      const linkId = c.req.param("linkId");
      const l = await linkState(linkId);
      if (!l) return c.html(notFoundPage(readerOf(c), "Payment link not found"), 404);
      return c.html(mockCheckoutPage(readerOf(c), { linkId, amountPaise: Number(l.amount), status: l.status }));
    });

    app.post("/pay/mock/:linkId/pay", async (c) => {
      const linkId = c.req.param("linkId");
      const l = await linkState(linkId);
      if (!l) return c.html(notFoundPage(readerOf(c), "Payment link not found"), 404);
      if (l.status === "paid" || l.status === "cancelled") return c.redirect(`/pay/mock/${linkId}`, 303);
      const sim = await simulateMockPayment(db, opts.gateway, linkId, now());
      lastEvent.set(linkId, { rawBody: sim.rawBody, eventId: sim.headers.eventId });
      return c.redirect(sim.result.receiptPath ?? `/pay/mock/${linkId}`, 303);
    });

    app.post("/pay/mock/:linkId/replay", async (c) => {
      const linkId = c.req.param("linkId");
      const l = await linkState(linkId);
      const last = lastEvent.get(linkId);
      if (!l || !last) return c.html(notFoundPage(readerOf(c), "Earlier payment event not found"), 404);
      const eventId = c.req.query("mode") === "new-event-id" ? `${last.eventId}_redelivered` : last.eventId;
      const r = await handleGatewayWebhook(db, opts.gateway, last.rawBody, {
        signature: signWebhook(last.rawBody, opts.gateway.webhookSecret),
        eventId,
      });
      const posted = await db.query<{ n: number }>(
        `select count(*)::int as n from invoice_gateway_payments g join invoice_payment_links il on il.id = g.link_id
          where il.provider_link_id = $1`,
        [linkId],
      );
      return c.html(mockCheckoutPage(readerOf(c, undefined, `/pay/mock/${linkId}`), {
        linkId,
        amountPaise: Number(l.amount),
        status: l.status,
        message: [
          `Gateway event ${eventId} delivered again.`,
          `Result: ${r.outcome} (${r.detail})`,
          `Payments posted for this link: ${posted.rows[0]!.n}`,
        ].join("\n"),
      }));
    });
  }

  return app;
}
