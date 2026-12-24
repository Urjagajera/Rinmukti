import type { TwilioVoice } from "./twilioVoice";
import { eligibleQuestion, type AskAi } from "./askAi";
import { draftScan, reviewScan } from "./scan";
import { recoveryPdf } from "./recoveryPdf";
import { bodyLimit } from "hono/body-limit";
import { createHash } from "node:crypto";
import type { Context, Hono } from "hono";
import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";
import {
  DEFAULT_SELLER_SETTINGS, findHeader, guessMapping, IMPORT_FIELDS, importFieldLabel, istDate, LANGUAGES, missingForImport,
  parseLooseAmount, parseLoosePhone, parseTable, type ImportField,
} from "@rinmukti/core";
import { mayHideCredits, readTable } from "./readTable";
import {
  briefingClock, briefingDesk, generateBriefing, setBriefingSchedule,
  askOwner, recoveryFile, recoveryQueue,
  buyerCredit, setCreditLimit,
  attachProof, disputeDesk, proofKinds, readProof, reviewDispute,
  whatsappDesk, whatsappTurn,
  listPlans, reviewPlan,
  scheduleVoice, finishVoice, voiceDesk, dispatchVoice,
  addOutgoing,
  completeOwnerTask,
  getCashView,
  markOutgoingPaid,
  removeOutgoing,
  saveCashBalance,
  getCashCycle,
  memoryOutbox,
  runRemindersFor,
  getOwner,
  getOwnerBuyers,
  getOwnerMessages,
  getOwnerOverview,
  getOwnerPayments,
  getOwnerTasks,
  getTaskWhatsAppOffers,
  getReceivables,
  importInvoices,
  loadImportLayout,
  previewImport,
  saveImportLayout,
  loadSellerSettings,
  RuleError,
  saveSellerSettings,
  ownerLogin,
  searchOwner,
  getBuyerProfile,
  createBill,
  correctBill,
  getOwnerBill,
  setBuyerContactPreference,
  type Db,
  type OwnerProfile,
} from "@rinmukti/db";

type Env = { Variables: { owner: OwnerProfile } };

const loginBody = z.object({ code: z.string().min(2).max(20), pin: z.string().regex(/^\d{4,8}$/) });
/** Bills filters from the address bar. An empty form field means "any". */
const billsQ = z.preprocess((v) => Object.fromEntries(Object.entries(v as Record<string, string>).filter(([, x]) => x.trim())), z.object({
  band: z.string().toUpperCase().pipe(z.enum(["HIGH", "MEDIUM", "LOW"])).optional(),
  buyer: z.string().regex(/^[A-Za-z0-9_-]{1,30}$/).optional(),
  status: z.enum(["open", "part_paid", "promise_to_pay", "disputed"]).optional(),
  due: z.enum(["overdue", "week"]).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  q: z.string().max(80).optional(),
}));
const buyerCode = z.string().regex(/^[A-Za-z0-9_-]{1,30}$/);
const contactBody = z
  .object({ optedOut: z.boolean().optional(), whatsappOptIn: z.boolean().optional(), phone: z.string().max(40).optional(), language: z.enum(LANGUAGES).optional() })
  .refine((b) => Object.values(b).some((v) => v !== undefined), "nothing to change");
/** Typed as people write it, such as 1,25,000 or ₹ 500. */
const amountText = z.string().max(40).transform((s, ctx) => {
  const n = parseLooseAmount(s);
  if (n === null) ctx.addIssue({ code: "custom", message: "Enter an amount, for example 1,25,000." });
  return n ?? 0;
});
const newBillBody = z.object({
  submission: z.uuid(),
  buyerCode,
  number: z.string().trim().min(1).max(60),
  invoiceDate: z.iso.date(),
  dueDate: z.iso.date(),
  amount: z.string().trim().min(1).max(40),
  received: z.string().trim().max(40).optional(),
}).strict();
const correctionBody = z.object({
  invoiceDate: z.iso.date(),
  dueDate: z.iso.date(),
  amount: amountText.pipe(z.number().positive().max(999_999_999_999)),
  reason: z.string().max(300),
}).strict();
const balanceBody = z.object({ balance: amountText });
const outgoingBody = z.object({
  name: z.string().trim().min(1, "Say what the payment is for.").max(80),
  amount: amountText,
  firstDue: z.string().max(10),
  repeats: z.enum(["once", "weekly", "monthly"]),
});
const taskBody = z.object({ note: z.string().min(3).max(1000) });
const importBody = (maxBytes: number) => z.object({
  fileName: z.string().min(1).max(200),
  /** The file itself, base64. */
  data: z.base64().min(1).max(Math.ceil(maxBytes / 3) * 4, "file is too large"),
  sheet: z.string().max(100).optional(),
  mapping: z.partialRecord(z.enum(IMPORT_FIELDS as [ImportField, ...ImportField[]]), z.number().int().min(0).max(199)).optional(),
  options: z.object({ creditDays: z.number().int().min(0).max(365).nullish(), language: z.enum(LANGUAGES).optional() }).optional(),
});
/** Shown first on the upload page; the rest are under "More columns". */
const MAIN_FIELDS: ImportField[] = ["invoice_number", "buyer_name", "invoice_date", "due_date", "amount", "amount_pending", "amount_paid", "paid_on", "buyer_phone", "buyer_city"];
const idParam = z.coerce.number().int().positive();

/** Wrong PINs allowed per business code before a short wait, so a 4-digit PIN cannot be guessed online. */
const MAX_WRONG_PINS = 10;
const WRONG_PIN_WINDOW_MS = 10 * 60_000;

/** Endpoints for the MSME business owner (M11). Same app and process as the other APIs. */
export function registerOwnerRoutes(
  app: Hono<any>,
  opts: {
    db: Db;
    voice?: TwilioVoice;
    askAi?: AskAi;
    authSecret: Uint8Array;
    tokenTtl?: string;
    now: () => Date;
    publicBaseUrl: string;
    /** Largest invoice file the owner may upload (MAX_UPLOAD_MB). */
    maxUploadBytes?: number;
  },
) {
  const { db, authSecret, now } = opts;
  const o = app as unknown as Hono<Env>;
  const actor = (p: OwnerProfile) => `owner:${p.code}`;
  /** In memory: one API process serves every sign-in. */
  const wrongPins = new Map<string, { count: number; until: number }>();
  const upload = importBody(opts.maxUploadBytes ?? 5_000_000);

  o.post("/api/owner/login", async (c) => {
    const body = loginBody.parse(await c.req.json());
    const key = body.code.trim().toUpperCase();
    const t = now().getTime();
    for (const [k, v] of wrongPins) if (v.until <= t) wrongPins.delete(k);
    const seen = wrongPins.get(key);
    if (seen && seen.count >= MAX_WRONG_PINS) return c.json({ error: "too_many_attempts" }, 429);
    // Counted before the check, so parallel guesses cannot slip past the limit.
    wrongPins.set(key, { count: (seen?.count ?? 0) + 1, until: seen?.until ?? t + WRONG_PIN_WINDOW_MS });
    const owner = await ownerLogin(db, body.code, body.pin);
    if (!owner) return c.json({ error: "invalid_credentials" }, 401);
    wrongPins.delete(key);
    const token = await new SignJWT({ role: "owner" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(String(owner.sellerId))
      .setIssuedAt()
      .setExpirationTime(opts.tokenTtl ?? "12h")
      .sign(authSecret);
    return c.json({ token, owner });
  });

  o.use("/api/owner/*", async (c, next) => {
    if (c.req.path === "/api/owner/login") return next();
    const header = c.req.header("authorization") ?? "";
    try {
      const { payload } = await jwtVerify(header.startsWith("Bearer ") ? header.slice(7) : "", authSecret, { algorithms: ["HS256"] });
      if (payload.role !== "owner" || !payload.sub) throw new Error("wrong role");
      const owner = await getOwner(db, Number(payload.sub));
      if (!owner) throw new Error("no owner");
      c.set("owner", owner);
    } catch {
      return c.json({ error: "unauthorized" }, 401);
    }
    return next();
  });

  const today = () => istDate(now());

  o.get("/api/owner/briefing", async c => {
    c.header("Cache-Control", "private, no-store");
    return c.json(await briefingDesk(db, c.get("owner").sellerId, now()));
  });
  o.post("/api/owner/briefing/schedule", async c => {
    const input = z.object({ enabled: z.boolean(), time: z.string().regex(briefingClock) }).strict().parse(await c.req.json());
    await setBriefingSchedule(db, c.get("owner").sellerId, input, now());
    return c.json({ ok: true });
  });
  o.post("/api/owner/briefing/generate", async c => {
    z.object({}).strict().parse(await c.req.json());
    return c.json({ result: await generateBriefing(db, c.get("owner").sellerId, now(), "manual") });
  });

  o.post("/api/owner/ask", bodyLimit({ maxSize: 4096 }), async c => {
    const { question, suggestId } = z.object({
      question: z.string().trim().min(1).max(240), suggestId: z.uuid().optional(),
    }).strict().parse(await c.req.json());
    c.header("Cache-Control", "private, no-store");
    const seller = c.get("owner").sellerId;
    const answer = await askOwner(db, seller, today(), question);
    if (!opts.askAi || answer.status !== "unsupported" || !eligibleQuestion(question)) return c.json(answer);
    if (!suggestId) return c.json({ ...answer, aiOptions: opts.askAi.providers });
    const suggestion = await opts.askAi.suggest(question, "ask:" + seller + ":" + suggestId);
    return c.json(suggestion ? {
      ...answer, suggestion, headline: "Did you mean this question?",
      detail: "Check the wording before viewing your business totals.",
    } : { ...answer, detail: "No AI suggestion available. Choose a question below or try different wording." });
  });

  o.get("/api/owner/recovery", async c => {
    const seller = c.get("owner").sellerId;
    const bills = await recoveryQueue(db, seller);
    const requested = c.req.query("invoice");
    const id = requested === undefined ? bills[0]?.id : Number(requested);
    const file = id && bills.some(b => b.id === id) ? await recoveryFile(db, seller, id, today()) : null;
    c.header("Cache-Control", "private, no-store");
    return c.json({ bills, file });
  });
  o.get("/api/owner/recovery/:id/pdf", async c => {
    const id = idParam.parse(c.req.param("id"));
    const file = await recoveryFile(db, c.get("owner").sellerId, id, today());
    return c.body(new Uint8Array(await recoveryPdf(file)), 200, {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="recovery-${id}.pdf"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
  });

  const maxProof = opts.maxUploadBytes ?? 5_000_000;
  o.get("/api/owner/disputes", async c => c.json({
    ...await disputeDesk(db, c.get("owner").sellerId), proofKinds, maxProof,
  }));
  o.post("/api/owner/disputes/:id/review", async c => {
    const body = z.object({ resolve: z.boolean(), response: z.string().trim().min(3).max(1000) }).parse(await c.req.json());
    await reviewDispute(db, c.get("owner").sellerId, idParam.parse(c.req.param("id")), body.resolve, body.response, now());
    return c.json({ok: true});
  });
  o.post("/api/owner/proof", bodyLimit({ maxSize: Math.ceil(maxProof / 3) * 4 + 4096 }), async c => {
    const body = z.object({
      invoice: idParam, kind: z.enum(proofKinds), name: z.string().trim().min(1).max(255),
      data: z.base64().min(1).max(Math.ceil(maxProof / 3) * 4),
    }).parse(await c.req.json());
    const bytes = Buffer.from(body.data, "base64");
    if (bytes.length > maxProof) throw new RuleError("File exceeds the upload limit.");
    return c.json(await attachProof(db, c.get("owner").sellerId, body.invoice, body.kind, body.name, bytes, now()));
  });
  o.get("/api/owner/proof/:id", async c => {
    const id = idParam.parse(c.req.param("id"));
    const file = await readProof(db, c.get("owner").sellerId, id);
    const ext = file.mime === "application/pdf" ? "pdf" : file.mime === "image/png" ? "png" : "jpg";
    return new Response(new Uint8Array(file.content), { headers: {
      "Content-Type": file.mime, "Content-Disposition": `attachment; filename="delivery-${id}.${ext}"`,
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    }});
  });

  o.get("/api/owner/whatsapp", async c => {
    const invoice = idParam.optional().parse(c.req.query("invoice"));
    return c.json(await whatsappDesk(db, c.get("owner").sellerId, invoice, opts.publicBaseUrl, now()));
  });
  o.post("/api/owner/whatsapp", async c => {
    const base = z.object({ invoice: idParam, buyer: idParam, event: z.uuid(), language: z.enum(["en", "hi", "gu"]) });
    const text = z.string().trim().min(1).max(1000);
    const input = z.discriminatedUnion("action", [
      base.extend({ action: z.literal("message"), text }),
      base.extend({ action: z.literal("confirm"), exchange: idParam }),
      base.extend({ action: z.literal("answer"), exchange: idParam, text }),
    ]).parse(await c.req.json());
    return c.json(await whatsappTurn(db, c.get("owner").sellerId, input, now()));
  });

  o.get("/api/owner/installments", async c => c.json(await listPlans(db, c.get("owner").sellerId)));
  o.post("/api/owner/installments/:id", async c => {
    const body = z.object({ approve: z.boolean(), note: z.string().trim().max(300) }).parse(await c.req.json());
    await reviewPlan(db, c.get("owner").sellerId, idParam.parse(c.req.param("id")), body.approve, body.note, now());
    return c.json({ ok: true });
  });

  o.get("/api/owner/voice", async c => c.json({ ...await voiceDesk(db,c.get("owner").sellerId), twilio: Boolean(opts.voice), speechEnabled: opts.voice?.speechEnabled ?? false }));
  o.post("/api/owner/voice", async c => {
    const seller = c.get("owner").sellerId;
    const body = z.discriminatedUnion("action", [
      z.object({action:z.literal("run")}),
      z.object({action:z.literal("schedule"), speech:z.boolean().optional(), delivery:z.enum(["simulated","twilio"]).optional(), invoice:idParam, language:z.enum(["en","hi","gu"]),
        days:z.union([z.literal(2),z.literal(3),z.null()]), date:z.iso.date().optional(),
        time:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), consent:z.literal(true)}),
      z.object({action:z.literal("finish"), id:idParam,
        outcome:z.enum(["callback","stop","paid_claim","dispute","promise","human","no_answer","cancel"]),
        callback:z.string().max(16).optional()}),
    ]).parse(await c.req.json());
    if (body.action==="schedule") return c.json(await scheduleVoice(db,seller,body,now(),opts.voice));
    if (body.action==="run") await dispatchVoice(db,seller,now(),opts.voice);
    else await finishVoice(db,seller,body,now());
    return c.json({ok:true});
  });

  o.get("/api/owner/me", (c) => c.json(c.get("owner")));

  o.get("/api/owner/overview", async (c) => c.json(await getOwnerOverview(db, c.get("owner").sellerId, today())));

  o.get("/api/owner/receivables", async (c) => {
    const { buyer, from, to, ...rest } = billsQ.parse(c.req.query());
    return c.json(await getReceivables(db, c.get("owner").sellerId, today(), { ...rest, buyerCode: buyer, dueFrom: from, dueTo: to, limit: 500 }));
  });

  o.get("/api/owner/search", async (c) => {
    c.header("Cache-Control", "private, no-store");
    return c.json(await searchOwner(db, c.get("owner").sellerId, z.string().max(80).parse(c.req.query("q") ?? "")));
  });

  o.get("/api/owner/credit", async c => {
    const asOf = today();
    return c.json({ asOf, buyers: await buyerCredit(db, c.get("owner").sellerId, asOf) });
  });
  o.post("/api/owner/credit/:code", async c => {
    const body = z.object({ limitPaise: z.number().int().nonnegative().max(99_999_999_999_999).nullable() }).parse(await c.req.json());
    await setCreditLimit(db, c.get("owner").sellerId, buyerCode.parse(c.req.param("code")), body.limitPaise, now());
    return c.json({ ok: true });
  });

  o.get("/api/owner/buyers", async (c) => c.json({ buyers: await getOwnerBuyers(db, c.get("owner").sellerId, today()) }));

  o.get("/api/owner/buyers/:code", async (c) => {
    c.header("Cache-Control", "private, no-store");
    return c.json(await getBuyerProfile(db, c.get("owner").sellerId, buyerCode.parse(c.req.param("code")), today()));
  });

  o.post("/api/owner/buyers/:code/contact", async (c) => {
    const body = contactBody.parse(await c.req.json());
    const me = c.get("owner");
    if (body.phone !== undefined) {
      const phone = parseLoosePhone(body.phone);
      if (!phone) return c.json({ error: "invalid_phone", message: "Enter a 10-digit phone number." }, 400);
      body.phone = phone;
    }
    try {
      await setBuyerContactPreference(db, me.sellerId, buyerCode.parse(c.req.param("code")), body, actor(me), now());
    } catch (e) {
      if (e instanceof Error && e.message.startsWith("unknown buyer")) return c.json({ error: "not_found", message: e.message }, 404);
      throw e;
    }
    return c.json({ ok: true });
  });

  o.get("/api/owner/tasks", async (c) => {
    const { sellerId } = c.get("owner");
    const tasks = await getOwnerTasks(db, sellerId);
    const offers = await getTaskWhatsAppOffers(db, sellerId, today(), opts.publicBaseUrl);
    return c.json({ tasks: tasks.map((t) => ({ ...t, whatsapp: offers.get(t.buyerCode) ?? { blocked: "nothing_overdue" } })) });
  });

  o.post("/api/owner/tasks/:id/done", async (c) => {
    const body = taskBody.parse(await c.req.json());
    const me = c.get("owner");
    await completeOwnerTask(db, me.sellerId, idParam.parse(c.req.param("id")), body.note, actor(me), now());
    return c.json({ ok: true });
  });

  /** Will the owner run short of cash, when, and whom to call. */
  o.get("/api/owner/cash", async (c) => c.json(await getCashView(db, c.get("owner").sellerId, today())));

  /** Runs a change to the owner's cash figures; a typing mistake comes back as one sentence. */
  const cashChange = async (c: Context<Env>, change: (me: OwnerProfile) => Promise<void>) => {
    try {
      await change(c.get("owner"));
      return c.json({ ok: true });
    } catch (e) {
      if (e instanceof z.ZodError) return c.json({ error: "invalid", message: e.issues[0]!.message }, 400);
      if (e instanceof RuleError) return c.json({ error: "invalid", message: e.message }, 400);
      throw e;
    }
  };
  o.post("/api/owner/cash/balance", (c) => cashChange(c, async (me) =>
    saveCashBalance(db, me.sellerId, balanceBody.parse(await c.req.json()).balance, today(), actor(me), now())));
  o.post("/api/owner/cash/outgoings", (c) => cashChange(c, async (me) =>
    addOutgoing(db, me.sellerId, outgoingBody.parse(await c.req.json()), today(), actor(me), now())));
  o.post("/api/owner/cash/outgoings/:id/paid", (c) => cashChange(c, (me) =>
    markOutgoingPaid(db, me.sellerId, idParam.parse(c.req.param("id")), today(), actor(me), now())));
  o.post("/api/owner/cash/outgoings/:id/remove", (c) => cashChange(c, (me) =>
    removeOutgoing(db, me.sellerId, idParam.parse(c.req.param("id")), actor(me), now())));

  o.get("/api/owner/cash-cycle", async (c) => c.json(await getCashCycle(db, c.get("owner").sellerId, today())));

  /**
   * "Send due reminders now": the same run as the schedule (fresh scores, then every contact rule:
   * hours, working days, caps per buyer, opt-outs, consent). Outside hours nothing goes out and the
   * answer says when it will. Messages go to the mock outbox until a WhatsApp/SMS provider is set up.
   */
  o.post("/api/owner/reminders/run", async (c) => {
    return c.json(await runRemindersFor(db, c.get("owner").sellerId, now(), memoryOutbox(), opts.publicBaseUrl, opts.voice));
  });

  /** The business's rules: contact hours and limits, reminder schedule, late-payment bands, cash views. */
  o.get("/api/owner/settings", async (c) =>
    c.json({ settings: await loadSellerSettings(db, c.get("owner").sellerId), defaults: DEFAULT_SELLER_SETTINGS }),
  );

  /** Saves the sections sent; open invoices are rescored and reminders replanned at once. */
  o.post("/api/owner/settings", async (c) => {
    const me = c.get("owner");
    try {
      return c.json(await saveSellerSettings(db, me.sellerId, await c.req.json(), actor(me), now()));
    } catch (e) {
      if (e instanceof RuleError) return c.json({ error: "invalid_settings", message: e.message }, 400);
      throw e;
    }
  });

  o.get("/api/owner/payments", async (c) => c.json({ payments: await getOwnerPayments(db, c.get("owner").sellerId) }));

  o.get("/api/owner/messages", async (c) => c.json({ messages: await getOwnerMessages(db, c.get("owner").sellerId) }));

  /** One bill typed by the owner, and corrections to an unpaid one (M43). */
  o.post("/api/owner/bills", async (c) => {
    const me = c.get("owner");
    const { submission, ...bill } = newBillBody.parse(await c.req.json());
    return c.json(await createBill(db, me.sellerId, bill, submission, today(), actor(me)));
  });
  o.get("/api/owner/bills/:id", async (c) => c.json(await getOwnerBill(db, c.get("owner").sellerId, idParam.parse(c.req.param("id")))));
  o.post("/api/owner/bills/:id/correct", async (c) => {
    const me = c.get("owner");
    const body = correctionBody.parse(await c.req.json());
    return c.json(await correctBill(db, me.sellerId, idParam.parse(c.req.param("id")), body, today(), actor(me), now()));
  });

  const scanLimit = opts.maxUploadBytes ?? 5_000_000;
  o.post("/api/owner/invoices/scan", bodyLimit({ maxSize: Math.ceil(scanLimit / 3) * 4 + 4096 }), async c => {
    const input = upload.parse(await c.req.json());
    const bytes = Buffer.from(input.data, "base64");
    if (bytes.length > scanLimit) throw new RuleError("File exceeds the upload limit.");
    c.header("Cache-Control", "private, no-store");
    return c.json(await draftScan(bytes, c.get("owner").sellerId, authSecret));
  });
  o.post("/api/owner/invoices/scan/review", bodyLimit({ maxSize: 8192 }), async c => {
    const me = c.get("owner");
    c.header("Cache-Control", "private, no-store");
    return c.json(await reviewScan(db, me.sellerId, authSecret, await c.req.json(), today(), actor(me)));
  });

  /** Opens the file and settles which sheet, columns and options apply: chosen now, else remembered, else guessed. */
  async function openImport(sellerId: number, raw: unknown) {
    const body = upload.parse(raw);
    const buf = Buffer.from(body.data, "base64");
    const sheets = await readTable(buf);
    const found = sheets.map((s) => ({ ...s, header: findHeader(s.rows) }));
    const sheet = found.find((s) => s.name === body.sheet) ?? found.reduce((a, b) => (b.header.matched > a.header.matched ? b : a));
    const headers = sheet.rows[sheet.header.index]!;
    const layout = body.mapping ? null : await loadImportLayout(db, sellerId, headers);
    const mapping = body.mapping ?? layout?.mapping ?? guessMapping(headers);
    const options = body.options ?? layout?.options ?? {};
    const missing = missingForImport(mapping, options);
    const parsed = missing.length ? null : parseTable(sheet.rows, sheet.header.index, mapping, options);
    return { body, buf, sheets, sheet, headers, remembered: !!layout, mapping, options, missing, parsed };
  }

  /** What an import of this file would do. Saves nothing. */
  o.post("/api/owner/invoices/preview", async (c) => {
    const { sellerId } = c.get("owner");
    try {
      const f = await openImport(sellerId, await c.req.json());
      const body = f.sheet.rows.slice(f.sheet.header.index + 1);
      const width = Math.max(f.headers.length, ...body.map((r) => r.length));
      return c.json({
        sheets: f.sheets.map((s) => s.name),
        sheet: f.sheet.name,
        columns: Array.from({ length: width }, (_, index) => ({
          index,
          name: f.headers[index]?.trim() || `Column ${index + 1}`,
          sample: (body.find((r) => r[index])?.[index] ?? "").slice(0, 24),
        })).filter((x) => f.headers[x.index]?.trim() || x.sample),
        fields: IMPORT_FIELDS.map((key) => ({ key, label: importFieldLabel(key), main: MAIN_FIELDS.includes(key) })),
        mapping: f.mapping,
        options: f.options,
        remembered: f.remembered,
        missing: f.missing,
        mayHideCredits: mayHideCredits(f.buf),
        badPhones: f.parsed?.badPhones ?? 0,
        preview: f.parsed ? await previewImport(db, sellerId, f.parsed) : null,
      });
    } catch (e) {
      if (e instanceof RuleError) return c.json({ error: "bad_file", message: e.message }, 400);
      throw e;
    }
  });

  o.post("/api/owner/invoices/import", async (c) => {
    const me = c.get("owner");
    try {
      const f = await openImport(me.sellerId, await c.req.json());
      if (!f.parsed) return c.json({ error: "missing_columns", message: `Still needed: ${f.missing.join(", ")}.` }, 400);
      const file = { name: f.body.fileName, sha256: createHash("sha256").update(f.buf).digest("hex") };
      const result = await importInvoices(db, me.sellerId, file, f.parsed, today(), actor(me));
      await saveImportLayout(db, me.sellerId, f.headers, f.mapping, f.options);
      return c.json(result);
    } catch (e) {
      if (e instanceof RuleError) return c.json({ error: "bad_file", message: e.message }, 400);
      throw e;
    }
  });
}
