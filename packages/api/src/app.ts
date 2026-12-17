import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";
import {
  agentAddNote,
  agentRaiseDispute,
  agentRecordPromise,
  agentCasePayments,
  agentCreatePaymentLink,
  getReceipt,
  getBuyerPage,
  getInvoiceReceipt,
  createInvoicePaymentLink,
  mockLinkState,
  recordLinkOpened,
  handleGatewayWebhook,
  PaymentError,
  RuleError,
  simulateMockPayment,
  signWebhook,
  type PaymentGateway,
  agentCheckIn,
  agentLogin,
  agentRequestContact,
  ForbiddenError,
  getAgentWorklist,
  getCaseHistory,
  NotFoundError,
  type AgentProfile,
  type Db,
} from "@rinmukti/db";
import { registerManagerRoutes } from "./managerRoutes";
import { registerOwnerRoutes } from "./ownerRoutes";
import { istDate } from "@rinmukti/core";
import { buyerPage, invoiceReceiptPage, mockCheckoutPage, notFoundPage, receiptPage } from "./pages";

export interface ApiOptions {
  db: Db;
  /** HMAC secret for agent tokens. Must be at least 32 bytes. */
  authSecret: Uint8Array;
  tokenTtl?: string;
  /** Payment gateway: Razorpay (test/live keys) or the built-in mock. */
  gateway: PaymentGateway;
  /** Address buyers use to reach this server (links in reminder messages). */
  publicBaseUrl?: string;
  now?: () => Date;
}

type Env = { Variables: { agent: AgentProfile } };

const isoDate = z.string().datetime({ offset: true }).transform((s) => new Date(s));
const uuid = z.string().uuid();
const caseId = z.coerce.number().int().positive();

const loginBody = z.object({ employeeCode: z.string().min(1).max(40), pin: z.string().regex(/^\d{4,8}$/) });
const contactBody = z.object({
  clientActionId: uuid,
  caseId,
  channel: z.enum(["CALL", "SMS", "WHATSAPP", "EMAIL"]),
  target: z.enum(["BORROWER", "GUARANTOR", "THIRD_PARTY"]),
  at: isoDate,
});
const checkInBody = z.object({
  clientActionId: uuid,
  caseId,
  at: isoDate,
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyMeters: z.number().nonnegative().nullable(),
  mocked: z.boolean().nullable(),
  place: z.enum(["CHOSEN_PLACE", "RESIDENCE", "WORKPLACE"]),
  capturedOffline: z.boolean(),
});
const paymentLinkBody = z.object({
  clientActionId: uuid,
  caseId,
  amountPaise: z.number().int().min(100).max(10_000_000_000),
});
const promiseBody = z.object({
  clientActionId: uuid,
  caseId,
  amountPaise: z.number().int().min(100),
  promisedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  source: z.enum(["field_visit", "call"]),
  note: z.string().max(1000).optional(),
});
const disputeBody = z.object({
  clientActionId: uuid,
  caseId,
  reason: z.enum(["ALREADY_PAID", "AMOUNT_WRONG", "NOT_MY_LOAN", "HARASSMENT", "OTHER"]),
  note: z.string().min(3).max(2000),
});
const noteBody = z.object({
  clientActionId: uuid,
  caseId,
  at: isoDate,
  language: z.enum(["gu", "hi", "mr", "en"]),
  text: z.string().max(5000).optional(),
  audioBase64: z.string().max(2_800_000).optional(),
  audioMime: z.string().max(50).optional(),
  audioSeconds: z.number().nonnegative().max(600).optional(),
  visitId: z.number().int().positive().optional(),
});

export function createApp(opts: ApiOptions) {
  const { db, authSecret } = opts;
  if (authSecret.length < 32) throw new Error("authSecret must be at least 32 bytes");
  const now = opts.now ?? (() => new Date());
  const app = new Hono<Env>();

  app.use("*", cors());
  app.onError((err, c) => {
    if (err instanceof z.ZodError) return c.json({ error: "invalid_request", issues: err.issues }, 400);
    if (err instanceof ForbiddenError) return c.json({ error: "forbidden", message: err.message }, 403);
    if (err instanceof NotFoundError) return c.json({ error: "not_found", message: err.message }, 404);
    if (err instanceof PaymentError) return c.json({ error: "payment_error", message: err.message }, 422);
    if (err instanceof RuleError) return c.json({ error: "rule", message: err.message }, 409);
    console.error(err);
    return c.json({ error: "server_error" }, 500);
  });

  registerManagerRoutes(app, { db, authSecret, tokenTtl: opts.tokenTtl, now });
  registerOwnerRoutes(app, { db, authSecret, tokenTtl: opts.tokenTtl, now, publicBaseUrl: opts.publicBaseUrl ?? "http://localhost:8787" });

  app.get("/health", (c) => c.json({ ok: true, time: now().toISOString() }));

  app.post("/api/agent/login", async (c) => {
    const body = loginBody.parse(await c.req.json());
    const agent = await agentLogin(db, body.employeeCode, body.pin);
    if (!agent) return c.json({ error: "invalid_credentials" }, 401);
    const token = await new SignJWT({ role: "agent" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(String(agent.id))
      .setIssuedAt()
      .setExpirationTime(opts.tokenTtl ?? "12h")
      .sign(authSecret);
    return c.json({ token, agent });
  });

  // Everything below needs a valid agent token.
  app.use("/api/agent/*", async (c, next) => {
    if (c.req.path === "/api/agent/login") return next();
    const header = c.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    try {
      const { payload } = await jwtVerify(token, authSecret, { algorithms: ["HS256"] });
      if (payload.role !== "agent" || !payload.sub) throw new Error("wrong role");
      const r = await db.query<Record<string, unknown>>(
        `select ag.id, ag.employee_code, ag.full_name, ag.active, ra.name as agency_name, br.code as branch_code
           from agents ag left join recovery_agencies ra on ra.id = ag.agency_id left join branches br on br.id = ag.branch_id
          where ag.id = $1`,
        [Number(payload.sub)],
      );
      const a = r.rows[0];
      if (!a || !a.active) throw new Error("agent inactive");
      c.set("agent", {
        id: Number(a.id),
        employeeCode: String(a.employee_code),
        fullName: String(a.full_name),
        agencyName: a.agency_name === null ? null : String(a.agency_name),
        branchCode: a.branch_code === null ? null : String(a.branch_code),
      });
    } catch {
      return c.json({ error: "unauthorized" }, 401);
    }
    return next();
  });

  app.get("/api/agent/worklist", async (c) => c.json(await getAgentWorklist(db, c.get("agent"), now())));

  app.get("/api/agent/cases/:id/history", async (c) =>
    c.json({ history: await getCaseHistory(db, c.get("agent").id, caseId.parse(c.req.param("id"))) }),
  );

  const replyOnce = <T>(c: Context<Env>, r: { replayed: boolean; result: T }) =>
    c.json({ ...r.result, replayed: r.replayed }, r.replayed ? 200 : 201);

  app.post("/api/agent/contact-requests", async (c) => {
    const body = contactBody.parse(await c.req.json());
    return replyOnce(c, await agentRequestContact(db, c.get("agent").id, body));
  });

  app.post("/api/agent/check-ins", async (c) => {
    const body = checkInBody.parse(await c.req.json());
    return replyOnce(c, await agentCheckIn(db, c.get("agent").id, body, now()));
  });

  app.post("/api/agent/notes", async (c) => {
    const body = noteBody.parse(await c.req.json());
    return replyOnce(c, await agentAddNote(db, c.get("agent").id, body));
  });

  app.post("/api/agent/promises", async (c) => {
    const body = promiseBody.parse(await c.req.json());
    return replyOnce(c, await agentRecordPromise(db, c.get("agent").id, body, now()));
  });

  app.post("/api/agent/disputes", async (c) => {
    const body = disputeBody.parse(await c.req.json());
    return replyOnce(c, await agentRaiseDispute(db, c.get("agent").id, body, now()));
  });

  app.post("/api/agent/payment-links", async (c) => {
    const body = paymentLinkBody.parse(await c.req.json());
    return replyOnce(c, await agentCreatePaymentLink(db, opts.gateway, c.get("agent").id, body));
  });

  app.get("/api/agent/cases/:id/payments", async (c) =>
    c.json(await agentCasePayments(db, c.get("agent").id, caseId.parse(c.req.param("id")))),
  );

  // ---------- gateway webhook: the only way a payment gets confirmed ----------
  app.post("/webhooks/razorpay", async (c) => {
    if (opts.gateway.name !== "razorpay") return c.json({ error: "razorpay is not configured" }, 404);
    const raw = await c.req.text(); // the signature covers the exact raw body
    const r = await handleGatewayWebhook(db, opts.gateway, raw, {
      signature: c.req.header("x-razorpay-signature"),
      eventId: c.req.header("x-razorpay-event-id"),
    });
    return c.json({ outcome: r.outcome }, r.httpStatus);
  });

  // ---------- receipts (public, unguessable link) ----------
  app.get("/r/:token", async (c) => {
    const r = await getReceipt(db, c.req.param("token"));
    return r ? c.html(receiptPage(r)) : c.html(notFoundPage("Receipt"), 404);
  });

  // ---------- MSME invoice payments (M10): the page behind every reminder link ----------
  app.get("/b/:token", async (c) => {
    const token = c.req.param("token");
    const v = await getBuyerPage(db, token);
    if (!v) return c.html(notFoundPage("Payment page"), 404);
    await recordLinkOpened(db, token, now()); // the buyer responded to the reminder
    return c.html(buyerPage(token, v, istDate(now())));
  });

  app.post("/b/:token/pay", async (c) => {
    const token = c.req.param("token");
    const form = await c.req.parseBody({ all: true });
    const picked = ([] as unknown[]).concat(form.invoice ?? []).map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0);
    try {
      const link = await createInvoicePaymentLink(db, opts.gateway, token, form.all ? "all" : picked, now());
      return c.redirect(link.shortUrl, 303);
    } catch (e) {
      if (!(e instanceof PaymentError)) throw e;
      const v = await getBuyerPage(db, token);
      if (!v) return c.html(notFoundPage("Payment page"), 404);
      const msg = e.message === "nothing to pay" ? "Choose at least one invoice to pay." : e.message;
      return c.html(buyerPage(token, v, istDate(now()), msg), 400);
    }
  });

  app.get("/ir/:token", async (c) => {
    const r = await getInvoiceReceipt(db, c.req.param("token"));
    return r ? c.html(invoiceReceiptPage(r)) : c.html(notFoundPage("Receipt"), 404);
  });

  // ---------- mock checkout (only when no real gateway is configured) ----------
  if (opts.gateway.name === "mock") {
    const lastEvent = new Map<string, { rawBody: string; eventId: string }>();
    const linkState = (linkId: string) => mockLinkState(db, linkId);

    app.get("/pay/mock/:linkId", async (c) => {
      const linkId = c.req.param("linkId");
      const l = await linkState(linkId);
      if (!l) return c.html(notFoundPage("Payment link"), 404);
      return c.html(mockCheckoutPage({ linkId, amountPaise: Number(l.amount), status: l.status, kind: l.kind }));
    });

    app.post("/pay/mock/:linkId/pay", async (c) => {
      const linkId = c.req.param("linkId");
      const l = await linkState(linkId);
      if (!l) return c.html(notFoundPage("Payment link"), 404);
      if (l.status === "paid") return c.redirect(`/pay/mock/${linkId}`, 303);
      const sim = await simulateMockPayment(db, opts.gateway, linkId);
      lastEvent.set(linkId, { rawBody: sim.rawBody, eventId: sim.headers.eventId });
      return c.redirect(sim.result.receiptPath ?? `/pay/mock/${linkId}`, 303);
    });

    app.post("/pay/mock/:linkId/replay", async (c) => {
      const linkId = c.req.param("linkId");
      const l = await linkState(linkId);
      const last = lastEvent.get(linkId);
      if (!l || !last) return c.html(notFoundPage("Earlier payment event"), 404);
      const eventId = c.req.query("mode") === "new-event-id" ? `${last.eventId}_redelivered` : last.eventId;
      const r = await handleGatewayWebhook(db, opts.gateway, last.rawBody, {
        signature: signWebhook(last.rawBody, opts.gateway.webhookSecret),
        eventId,
      });
      const posted = await db.query<{ n: number }>(
        `select (select count(*) from payments p join payment_links pl on pl.id = p.payment_link_id where pl.provider_link_id = $1)
              + (select count(*) from invoice_gateway_payments g join invoice_payment_links il on il.id = g.link_id
                  where il.provider_link_id = $1) as n`,
        [linkId],
      );
      return c.html(mockCheckoutPage({
        linkId,
        amountPaise: Number(l.amount),
        status: l.status,
        kind: l.kind,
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
