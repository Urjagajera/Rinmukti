import { ownerBooks, type ZohoBooks } from "./books";
import type { TwilioVoice } from "./twilioVoice";
import { eligibleQuestion, type AskAi } from "./askAi";
import { audioType, MAX_AUDIO, type Speech } from "./sarvam";
import { draftScan, reviewScan } from "./scan";
import { recoveryPdf } from "./recoveryPdf";
import { HISTORY_CSV_ROWS, historyCsv, statementPdf, statementsCsv } from "./statementFiles";
import { integrationStatus } from "./integrations";
import { exportZip } from "./dataExport";
import { ownerNotices } from "./monitor";
import { permissionFor } from "./permissions";
import { readOwnerDetails, oneLine } from "./detailsBody";
import { buyerDigest, paymentSign } from "./buyerHistory";
import { bodyLimit } from "hono/body-limit";
import { createHash, createHmac, randomUUID } from "node:crypto";
import type { Context, Hono } from "hono";
import { decodeJwt, jwtVerify, SignJWT } from "jose";
import { z } from "zod";
import {
  addDays, can, DELIVERY_GROUPS, describeHistory, HISTORY_GROUPS, historyActor, historyLine, deviceName, PERMISSIONS, ROLES, type Answer, type Permission, type Role, DEFAULT_SELLER_SETTINGS, findHeader, guessMapping, IMPORT_FIELDS, importFieldLabel, istDate, LANGUAGES, missingForImport, setupAnswersSchema,
  parseLooseAmount, parseLoosePhone, parseTable, type ImportField,
} from "@rinmukti/core";
import { mayHideCredits, readTable } from "./readTable";
import {
  briefingClock, briefingDesk, generateBriefing, setBriefingSchedule,
  askOwner, NOT_YOURS, deleteAskChat, listAskChats, readAskChat, saveAsk, recoveryFile, recoveryQueue,
  buyerCredit, setCreditLimit,
  attachProof, disputeDesk, proofKinds, readProof, reviewDispute,
  whatsappDesk, whatsappTurn,
  getOrderCash, getPlanCash, listPlans, NO_PROMISES, promiseHistory, reviewPlan, billsForPlan, cancelPlan, offerPlan, planDates, stepState, MAX_INSTALLMENTS,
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
  getOwnerOverview,
  getHistory,
  openWork,
  getOwnerPayments,
  contactAdvice,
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
  addMember,
  getAlerts, keepAlerts, lastAlert, saveAlerts, stopAlerts, type AlertSender,
  agreePlan, getUsage, practiceCharge, setUsageLimits,
  changeOwnPin,
  changeOwnerPin,
  addSignIn,
  useSignIn,
  listSignIns,
  endSignIns,
  getMember,
  cancelInvite,
  createInvite,
  joinWithInvite,
  listInvites,
  plain,
  randomCode,
  listTeam,
  memberLogin,
  removeMember,
  resetMemberPin,
  setMemberRole,
  type By,
  finishTour,
  type Member,
  getSetup,
  previewSetup,
  approveSetup,
  getPredictionCheck,
  getCashStory,
  registerBusiness,
  checkRecoveryCode,
  resetPin,
  replaceRecoveryCode,
  cancelDeletion,
  dataNotices,
  exportBusiness,
  getDataControls,
  refuseWhileHeld,
  requestDeletion,
  hasRecoveryCode,
  getAgenda,
  getNotices,
  markNotices,
  createBill,
  correctBill,
  getOwnerBill,
  getBillPayments,
  countWaitingProofs,
  listPaymentProofs,
  readPaymentProof,
  refusePaymentProof,
  verifyPaymentProof,
  recordPayment,
  undoPayment,
  previewStatement,
  recordStatement,
  answerBuyerChange, listBuyerChanges, setBuyerContactPreference, setBuyerDetails, createBuyer, readBusiness, compareBuyerPan, buyerIdentity, recordIdentity, buyerPassport, answerReview,
  EMAIL_ADDRESS,
  getEmailSettings,
  listDeliveries,
  issueBuyerCode,
  getStatements,
  listBuyerAccess,
  endBuyerAccess,
  retryDelivery,
  setEmailReminders,
  type EmailSender,
  type Db,
  type PaymentGateway,
  type OwnerProfile,
} from "@rinmukti/db";

/** Whoever is signed in: the owner who registered (memberId 0) or someone they added. */
type SignedIn = OwnerProfile & { memberId: number; memberName: string | null; role: Role; mustChangePin: boolean };
/** signIn: the device this request came from. */
type Env = { Variables: { owner: SignedIn; signIn: string } };
const registered = (owner: OwnerProfile): SignedIn => ({ ...owner, memberId: 0, memberName: owner.ownerName, role: "OWNER", mustChangePin: false });
const asMember = (owner: OwnerProfile, m: Member): SignedIn => ({ ...owner, sessionVersion: m.sessionVersion, tourRole: m.tourRole, memberId: m.id, memberName: m.name, role: m.role, mustChangePin: m.mustChangePin });
const teamRole = z.enum(Object.keys(ROLES) as [Role, ...Role[]]);

const loginBody = z.object({ code: z.string().min(2).max(20), pin: z.string().regex(/^\d{4,8}$/), phone: z.string().trim().max(20).optional() });
const registerBody = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3,20}$/),
  legalName: oneLine(120),
  ownerName: oneLine(80),
  city: oneLine(60),
  state: oneLine(60),
  enterpriseSize: z.enum(["MICRO", "SMALL", "MEDIUM"]),
  isTrader: z.boolean(),
  udyamNumber: z.string().trim().toUpperCase().regex(/^UDYAM-[A-Z]{2}-\d{2}-\d{7}$/).optional(),
  pin: z.string().max(8),
}).strict();
const REGISTER_FIELD: Record<string, string> = {
  code: "Business code: use 3 to 20 letters or digits.", legalName: "Enter the business name.", ownerName: "Enter your name.",
  city: "Enter the city.", state: "Enter the state.", udyamNumber: "Udyam number: use the form UDYAM-GJ-01-1234567, or leave it empty.",
};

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
  .object({ optedOut: z.boolean().optional(), whatsappOptIn: z.boolean().optional(), phone: z.string().max(40).optional(),
    email: z.string().trim().max(200).regex(EMAIL_ADDRESS).optional(), language: z.enum(LANGUAGES).optional() })
  .refine((b) => Object.values(b).some((v) => v !== undefined), "nothing to change");
/** Typed as people write it, such as 1,25,000 or ₹ 500. */
const amountText = z.string().max(40).transform((s, ctx) => {
  const n = parseLooseAmount(s);
  if (n === null) ctx.addIssue({ code: "custom", message: "Enter an amount, for example 1,25,000." });
  return n ?? 0;
});
const newBillBody = z.object({
  submission: z.uuid(),
  buyerCode: buyerCode.optional(),
  newBuyer: z.object({ name: oneLine(200), phone: z.string().trim().max(40).optional() }).strict().optional(),
  number: z.string().trim().min(1).max(60),
  invoiceDate: z.iso.date(),
  dueDate: z.iso.date().optional(),
  amount: z.string().trim().min(1).max(40),
  received: z.string().trim().max(40).optional(),
}).strict().refine((b) => (b.buyerCode === undefined) !== (b.newBuyer === undefined), "choose one buyer");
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
const paymentBody = z.object({
  submission: z.uuid(),
  method: z.enum(["cash", "bank"]),
  amount: amountText,
  paidOn: z.iso.date(),
  reference: z.string().max(60).optional(),
  note: z.string().max(300).optional(),
  received: z.literal(true, { error: "Confirm that you have this money. A message or screenshot from the buyer is not enough." }),
  separate: z.boolean().optional(),
});
const proofPaymentBody = paymentBody.omit({ submission: true, note: true });
const allocation = z.object({ invoiceId: z.number().int().positive(), paise: z.number().int().positive() });
const download = (c: Context, body: string | Uint8Array<ArrayBuffer>, type: string, name: string) => c.body(body, 200, {
  "Content-Type": type,
  "Content-Disposition": `attachment; filename="${name.replace(/[^\w.-]/g, "-")}"`,
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
});
const historyQ = z.object({
  group: z.enum(HISTORY_GROUPS).optional(), q: z.string().trim().max(80).optional(), from: z.iso.date().optional(), to: z.iso.date().optional(),
  before: z.coerce.number().int().positive().optional(),
});
const idParam = z.coerce.number().int().positive();

/** Wrong PINs allowed per business code before a short wait, so a 4-digit PIN cannot be guessed online. */
const MAX_WRONG_PINS = 10;
const WRONG_PIN_WINDOW_MS = 10 * 60_000;
/** New businesses accepted by one server in that window. */
const MAX_REGISTRATIONS = 20;
/** Everything else under /api/owner needs a sign-in. */
const PUBLIC_PATHS = new Set(["/api/owner/login", "/api/owner/register", "/api/owner/recover", "/api/owner/recover/pin", "/api/owner/join"]);

/** Endpoints for the MSME business owner (M11). Same app and process as the other APIs. */
export function registerOwnerRoutes(
  app: Hono<any>,
  opts: {
    db: Db;
    gateway: PaymentGateway;
    email?: EmailSender;
    voice?: TwilioVoice;
    zoho?: ZohoBooks;
    alerts?: AlertSender;
    askAi?: AskAi;
    speech?: Speech;
    authSecret: Uint8Array;
    tokenTtl?: string;
    now: () => Date;
    publicBaseUrl: string;
    /** Server settings behind the integrations page. Never sent to the dashboard. */
    env?: NodeJS.ProcessEnv;
    /** Whether anyone may register a new business. */
    registration?: boolean;
    /** Largest invoice file the owner may upload (MAX_UPLOAD_MB). */
    maxUploadBytes?: number;
  },
) {
  const { db, authSecret, now } = opts;
  const o = app as unknown as Hono<Env>;
  const actor = (p: SignedIn) => (p.memberId ? `member:${p.memberId} ${p.memberName}` : `owner:${p.code}`);
  const by = (c: Context<Env>): By => { const p = c.get("owner"); return { actor: actor(p), memberId: p.memberId, version: p.sessionVersion, signIn: c.get("signIn") }; };
  const refuse = (c: Context<Env>) => c.json({ error: "role", message: `Your role, ${ROLES[c.get("owner").role].label}, does not allow this. Ask an owner of the business.` }, 403);
  /** In memory: one API process serves every sign-in. */
  const wrongPins = new Map<string, { count: number; until: number }>();
  const upload = importBody(opts.maxUploadBytes ?? 5_000_000);

  /** Counted before the check, so parallel guesses cannot slip past the limit. A right answer clears the count. */
  function allowTry(key: string, max = MAX_WRONG_PINS): boolean {
    const t = now().getTime();
    for (const [k, v] of wrongPins) if (v.until <= t) wrongPins.delete(k);
    const seen = wrongPins.get(key);
    if (seen && seen.count >= max) return false;
    wrongPins.set(key, { count: (seen?.count ?? 0) + 1, until: seen?.until ?? t + WRONG_PIN_WINDOW_MS });
    return true;
  }
  async function signIn(c: Context<any>, owner: OwnerProfile | SignedIn) {
    const memberId = "memberId" in owner ? owner.memberId : 0;
    const id = randomUUID();
    const token = await new SignJWT({ role: "owner", version: owner.sessionVersion, ...(memberId ? { member: memberId } : {}) })
      .setJti(id)
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(String(owner.sellerId))
      .setIssuedAt()
      .setExpirationTime(opts.tokenTtl ?? "12h")
      .sign(authSecret);
    await addSignIn(db, { sellerId: owner.sellerId, memberId, version: owner.sessionVersion },
      { id, device: deviceName(c.req.header("user-agent")), expiresAt: new Date(decodeJwt(token).exp! * 1000) }, now());
    return token;
  }

  o.post("/api/owner/login", async (c) => {
    const body = loginBody.parse(await c.req.json());
    const code = body.code.trim().toUpperCase();
    if (body.phone) {
      // Someone the owner added. Counted per person, so one of them cannot lock the others out.
      const phone = parseLoosePhone(body.phone);
      const key = `${code}|${phone ?? "?"}`;
      if (!allowTry(key)) return c.json({ error: "too_many_attempts" }, 429);
      const found = await memberLogin(db, code, phone, body.pin, now());
      if (!found) return c.json({ error: "invalid_credentials" }, 401);
      wrongPins.delete(key);
      const me = asMember((await getOwner(db, found.sellerId))!, found.member);
      return c.json({ token: await signIn(c, me), owner: me });
    }
    const key = code;
    if (!allowTry(key)) return c.json({ error: "too_many_attempts" }, 429);
    const owner = await ownerLogin(db, body.code, body.pin);
    if (!owner) return c.json({ error: "invalid_credentials" }, 401);
    wrongPins.delete(key);
    return c.json({ token: await signIn(c, owner), owner });
  });

  o.get("/api/owner/register", (c) => c.json({ open: !!opts.registration }));
  o.post("/api/owner/register", bodyLimit({ maxSize: 4096 }), async (c) => {
    c.header("Cache-Control", "no-store");
    if (!opts.registration) return c.json({ error: "closed", message: "New registrations are closed on this server." }, 403);
    const body = registerBody.safeParse(await c.req.json());
    if (!body.success) {
      return c.json({ error: "invalid", message: REGISTER_FIELD[String(body.error.issues[0]?.path[0])] ?? "Check the form and try again." }, 400);
    }
    if (!allowTry("#register", MAX_REGISTRATIONS)) return c.json({ error: "too_many_attempts", message: "Too many registrations just now. Try again in 10 minutes." }, 429);
    const { sellerId, recoveryCode } = await registerBusiness(db, body.data, now());
    const owner = (await getOwner(db, sellerId))!;
    return c.json({ token: await signIn(c, owner), owner, recoveryCode });
  });

  /** Step 1: business code and recovery code give a link that works once, for 15 minutes. */
  o.post("/api/owner/recover", bodyLimit({ maxSize: 4096 }), async (c) => {
    c.header("Cache-Control", "no-store");
    const body = z.object({ code: z.string().trim().min(2).max(20), recoveryCode: z.string().min(1).max(60) }).strict().parse(await c.req.json());
    const key = `#recover:${body.code.toUpperCase()}`;
    if (!allowTry(key)) return c.json({ error: "too_many_attempts", message: "Too many wrong codes. Wait 10 minutes, then try again." }, 429);
    const found = await checkRecoveryCode(db, body.code, body.recoveryCode);
    if (!found) return c.json({ error: "invalid_credentials", message: "The business code or recovery code is wrong." }, 401);
    wrongPins.delete(key);
    const reset = await new SignJWT({ version: found.version })
      .setProtectedHeader({ alg: "HS256" }).setAudience("owner-pin-reset").setSubject(String(found.sellerId))
      .setExpirationTime(Math.floor(now().getTime() / 1000) + 15 * 60).sign(authSecret);
    return c.json({ reset });
  });
  /** Step 2: the new PIN. */
  o.post("/api/owner/recover/pin", bodyLimit({ maxSize: 4096 }), async (c) => {
    c.header("Cache-Control", "no-store");
    const body = z.object({ reset: z.string().max(2048), pin: z.string().max(8) }).strict().parse(await c.req.json());
    const link = await jwtVerify(body.reset, authSecret, { algorithms: ["HS256"], audience: "owner-pin-reset", currentDate: now() }).catch(() => null);
    if (!link) return c.json({ error: "expired", message: "This recovery link has expired. Start again." }, 401);
    const sellerId = Number(link.payload.sub);
    const { recoveryCode, reviewTeam } = await resetPin(db, sellerId, Number(link.payload.version), body.pin, now());
    const owner = (await getOwner(db, sellerId))!;
    wrongPins.delete(owner.code);
    return c.json({ token: await signIn(c, owner), recoveryCode, reviewTeam });
  });

  /** Keyed with the server's secret, so a copy of the database is not enough to work out an open invite. */
  const inviteDigest = (business: string, code: string) => createHmac("sha256", authSecret).update(`invite:${business.toUpperCase()}:${plain(code)}`).digest("hex");
  o.post("/api/owner/join", bodyLimit({ maxSize: 4096 }), async (c) => {
    c.header("Cache-Control", "no-store");
    const body = z.object({ code: z.string().trim().min(2).max(20), invite: z.string().min(1).max(40), name: z.string().max(200), phone: z.string().max(40), pin: z.string().max(8) }).strict().parse(await c.req.json());
    const name = oneLine(80).safeParse(body.name);
    if (!name.success) return c.json({ error: "invalid", message: "Enter your name." }, 400);
    const phone = parseLoosePhone(body.phone);
    if (!phone) return c.json({ error: "invalid", message: "Enter a 10-digit mobile number." }, 400);
    const business = body.code.toUpperCase();
    const key = `#join:${business}`;
    if (!allowTry(key)) return c.json({ error: "too_many_attempts", message: "Too many tries. Wait 10 minutes, then try again." }, 429);
    const joined = await joinWithInvite(db, business, inviteDigest(business, body.invite), { name: name.data, phone, pin: body.pin }, now());
    // One answer for every reason, so guessing teaches nothing.
    if (!joined) return c.json({ error: "invite", message: "This invite does not work. Check both codes, or ask the owner for a new one." }, 400);
    wrongPins.delete(key);
    return c.json({ token: await signIn(c, asMember((await getOwner(db, joined.sellerId))!, joined.member)) });
  });

  o.use("/api/owner/*", async (c, next) => {
    if (PUBLIC_PATHS.has(c.req.path)) return next();
    const header = c.req.header("authorization") ?? "";
    try {
      const { payload } = await jwtVerify(header.startsWith("Bearer ") ? header.slice(7) : "", authSecret, { algorithms: ["HS256"] });
      if (payload.role !== "owner" || !payload.sub) throw new Error("wrong role");
      const owner = await getOwner(db, Number(payload.sub));
      if (!owner) throw new Error("no owner");
      let me: SignedIn;
      if (payload.member === undefined) me = registered(owner);
      else {
        // Read on every request, so a removal or a new role counts at once.
        const member = await getMember(db, owner.sellerId, Number(payload.member));
        if (!member) throw new Error("no member");
        me = asMember(owner, member);
      }
      if (me.sessionVersion !== (payload.version ?? 0)) throw new Error("signed out");
      if (!payload.jti || !(await useSignIn(db, me, payload.jti, now()))) throw new Error("signed out here");
      c.set("owner", me);
      c.set("signIn", payload.jti);
    } catch {
      return c.json({ error: "unauthorized" }, 401);
    }
    const me = c.get("owner");
    const needs = permissionFor(c.req.method, c.req.path);
    if (me.mustChangePin && !["/api/owner/me", "/api/owner/me/pin", "/api/owner/me/signout"].includes(c.req.path)) {
      return c.json({ error: "change_pin", message: "Choose your own PIN first." }, 403);
    }
    if (!needs || !can(me.role, needs)) return refuse(c);
    await next();
    // Whoever holds a buyer's link can promise, dispute or stop reminders as that buyer. Only people who send them get them.
    if (!can(me.role, "collect") && c.res.headers.get("content-type")?.startsWith("application/json")) {
      const text = await c.res.text();
      c.res = new Response(text.replace(/((?:\/|%2F)(?:b|stop)(?:\/|%2F))[\w-]{12,}/gi, "$1hidden"), c.res);
    }
  });

  const today = () => istDate(now());

  o.get("/api/owner/briefing", async c => {
    c.header("Cache-Control", "private, no-store");
    return c.json(await briefingDesk(db, c.get("owner").sellerId, now()));
  });
  o.post("/api/owner/briefing/schedule", async c => {
    const input = z.object({ enabled: z.boolean(), time: z.string().regex(briefingClock) }).strict().parse(await c.req.json());
    await setBriefingSchedule(db, c.get("owner").sellerId, input, now(), actor(c.get("owner")));
    return c.json({ ok: true });
  });
  o.post("/api/owner/briefing/generate", async c => {
    z.object({}).strict().parse(await c.req.json());
    return c.json({ result: await generateBriefing(db, c.get("owner").sellerId, now(), "manual") });
  });

  // M87: chats are private to whoever is signed in, and follow their role as it is now.
  const asker = (c: Context<Env>) => ({ sellerId: c.get("owner").sellerId, memberId: c.get("owner").memberId });
  const askMay = (c: Context<Env>) => ({ cash: can(c.get("owner").role, "cashRead"), credit: can(c.get("owner").role, "creditRead") });
  o.use("/api/owner/ask/*", async (c, next) => { await next(); c.header("Cache-Control", "private, no-store"); });
  o.get("/api/owner/ask/chats", async (c) => c.json({ chats: await listAskChats(db, asker(c)), voice: Boolean(opts.speech) }));
  o.get("/api/owner/ask/chats/:id", async (c) => {
    const may = askMay(c);
    return c.json({ messages: (await readAskChat(db, asker(c), idParam.parse(c.req.param("id")))).map((m) => {
      const hidden = (m.answer.topic === "cash" && !may.cash) || ((m.answer.topic === "credit" || m.answer.topic === "buyer") && !may.credit);
      return hidden ? { ...m, answer: { asOf: m.answer.asOf, topic: m.answer.topic, records: [], ...NOT_YOURS } } : m;
    }) });
  });
  o.post("/api/owner/ask/chats/:id/delete", async (c) => {
    await deleteAskChat(db, asker(c), idParam.parse(c.req.param("id")));
    return c.json({ ok: true });
  });
  /** The recording is the body. It becomes text and is not kept. */
  o.post("/api/owner/ask/voice", bodyLimit({ maxSize: MAX_AUDIO }), async (c) => {
    if (!opts.speech) throw new RuleError("Voice is not available now. Type your question.");
    const lang = z.enum(["en", "hi", "gu"]).parse(c.req.query("lang"));
    const audio = Buffer.from(await c.req.arrayBuffer());
    const type = audioType(audio);
    if (!type) throw new RuleError("This recording could not be read. Type your question.");
    const heard = await opts.speech.listen(asker(c).sellerId, randomUUID(), audio, type, lang);
    if (heard === undefined) throw new RuleError("Voice is not available now. Type your question.");
    if (!heard) throw new RuleError("No question was heard. Try again, or type it.");
    return c.json({ text: heard.slice(0, 240) });
  });
  o.post("/api/owner/ask", bodyLimit({ maxSize: 4096 }), async c => {
    const { question, suggestId, chatId, messageId, lang } = z.object({
      question: z.string().trim().min(1).max(240), suggestId: z.uuid().optional(),
      chatId: idParam.optional(), messageId: idParam.optional(), lang: z.enum(["en", "hi", "gu"]).optional(),
    }).strict().parse(await c.req.json());
    c.header("Cache-Control", "private, no-store");
    const who = asker(c), may = askMay(c);
    const reply = async (answer: Answer) => c.json({ ...answer, ...await saveAsk(db, who, { question, answer, chatId, messageId }, now()) });
    let answer = await askOwner(db, who.sellerId, today(), question, may);
    if (answer.status !== "unsupported" || !eligibleQuestion(question)) return reply(answer);
    // The rules know a few ways to ask in each language. For the rest, the question is put into English and tried again.
    let asked = question;
    if (opts.speech && (/[^\p{Script=Latin}\P{L}]/u.test(question) || (lang && lang !== "en"))) {
      const english = (await opts.speech.english(who.sellerId, randomUUID(), question))?.slice(0, 240);
      if (english) {
        const again = await askOwner(db, who.sellerId, today(), english, may);
        if (again.status !== "unsupported") return reply({ ...again, understood: again.topic === "buyer" || again.topic === "unknown" ? undefined : again.topic });
        if (eligibleQuestion(english)) asked = english;
      }
    }
    if (!opts.askAi) return reply(answer);
    if (!suggestId) return reply({ ...answer, aiOptions: opts.askAi.providers });
    const suggestion = await opts.askAi.suggest(asked, "ask:" + who.sellerId + ":" + suggestId);
    answer = suggestion ? {
      ...answer, suggestion, headline: "Did you mean this question?",
      detail: "Check the wording before viewing your business totals.",
    } : { ...answer, detail: "No AI suggestion available. Choose a question below or try different wording." };
    return reply(answer);
  });

  o.get("/api/owner/recovery", async c => {
    const seller = c.get("owner").sellerId;
    const { bills, soonest } = await recoveryQueue(db, seller, today());
    const requested = c.req.query("invoice");
    const id = requested === undefined ? (soonest[0] ?? bills[0])?.id : Number(requested);
    const file = id && bills.some(b => b.id === id) ? await recoveryFile(db, seller, id, today()) : null;
    c.header("Cache-Control", "private, no-store");
    return c.json({ bills, soonest, file });
  });
  o.get("/api/owner/recovery/:id/pdf", async c => {
    const id = idParam.parse(c.req.param("id"));
    const file = await recoveryFile(db, c.get("owner").sellerId, id, today());
    return download(c, new Uint8Array(await recoveryPdf(file)), "application/pdf", `recovery-${id}.pdf`);
  });

  // M60: statements. All five answers come from the same calculation.
  const statements = (c: Context<Env>, code?: string) => {
    const { from, to } = z.object({ from: z.iso.date(), to: z.iso.date() }).parse({ from: c.req.query("from"), to: c.req.query("to") });
    return getStatements(db, c.get("owner").sellerId, from, to, today(), code === undefined ? undefined : buyerCode.parse(code));
  };
  const named = (s: { from: string; to: string }, who: string, type: string) => `statement-${who}-${s.from}-to-${s.to}.${type}`;
  o.get("/api/owner/statements", async (c) => {
    const { statements: all, ...rest } = await statements(c);
    return c.json({ ...rest, buyers: all.map(({ entries, unpaid: _, ...s }) => ({ ...s, entries: entries.length })) });
  });
  o.get("/api/owner/statements/csv", async (c) => { const s = await statements(c); return download(c, statementsCsv(s), "text/csv; charset=utf-8", named(s, "all-buyers", "csv")); });
  o.get("/api/owner/buyers/:code/statement", async (c) => { const { statements: [statement], ...rest } = await statements(c, c.req.param("code")); return c.json({ ...rest, statement }); });
  o.get("/api/owner/buyers/:code/statement/pdf", async (c) => {
    const s = await statements(c, c.req.param("code"));
    return download(c, new Uint8Array(await statementPdf(s, s.statements[0]!)), "application/pdf", named(s, s.statements[0]!.buyer.code, "pdf"));
  });
  o.get("/api/owner/buyers/:code/statement/csv", async (c) => {
    const s = await statements(c, c.req.param("code"));
    return download(c, statementsCsv(s), "text/csv; charset=utf-8", named(s, s.statements[0]!.buyer.code, "csv"));
  });

  const maxProof = opts.maxUploadBytes ?? 5_000_000;
  o.get("/api/owner/disputes", async c => c.json({
    ...await disputeDesk(db, c.get("owner").sellerId), proofKinds, maxProof,
  }));
  o.post("/api/owner/disputes/:id/review", async c => {
    const body = z.object({ resolve: z.boolean(), response: z.string().trim().min(3).max(1000) }).parse(await c.req.json());
    if (body.resolve && !can(c.get("owner").role, "approve")) return refuse(c);
    await reviewDispute(db, c.get("owner").sellerId, idParam.parse(c.req.param("id")), body.resolve, body.response, now(), actor(c.get("owner")));
    return c.json({ok: true});
  });
  o.post("/api/owner/proof", bodyLimit({ maxSize: Math.ceil(maxProof / 3) * 4 + 4096 }), async c => {
    const body = z.object({
      invoice: idParam, kind: z.enum(proofKinds), name: z.string().trim().min(1).max(255),
      data: z.base64().min(1).max(Math.ceil(maxProof / 3) * 4),
    }).parse(await c.req.json());
    const bytes = Buffer.from(body.data, "base64");
    if (bytes.length > maxProof) throw new RuleError("File exceeds the upload limit.");
    return c.json(await attachProof(db, c.get("owner").sellerId, body.invoice, body.kind, body.name, bytes, now(), actor(c.get("owner"))));
  });
  const proofFile = (file: { mime: string; content: Uint8Array }, name: string) =>
    new Response(new Uint8Array(file.content), { headers: {
      "Content-Type": file.mime, "Content-Disposition": `attachment; filename="${name}.${file.mime === "application/pdf" ? "pdf" : file.mime === "image/png" ? "png" : "jpg"}"`,
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    }});
  o.get("/api/owner/proof/:id", async c => {
    const id = idParam.parse(c.req.param("id"));
    const file = await readProof(db, c.get("owner").sellerId, id);
    return proofFile(file, `delivery-${id}`);
  });

  o.get("/api/owner/whatsapp", async c => {
    const invoice = idParam.optional().parse(c.req.query("invoice"));
    const desk = await whatsappDesk(db, c.get("owner").sellerId, invoice, opts.publicBaseUrl, now());
    return c.json(can(c.get("owner").role, "collect") ? desk : { ...desk, thread: desk.thread.map((m) => ({ ...m, link: null })) });
  });
  o.post("/api/owner/whatsapp", async c => {
    const base = z.object({ invoice: idParam, buyer: idParam, event: z.uuid(), language: z.enum(["en", "hi", "gu"]) });
    const text = z.string().trim().min(1).max(1000);
    const input = z.discriminatedUnion("action", [
      base.extend({ action: z.literal("message"), text }),
      base.extend({ action: z.literal("confirm"), exchange: idParam }),
      base.extend({ action: z.literal("answer"), exchange: idParam, text }),
    ]).parse(await c.req.json());
    return c.json(await whatsappTurn(db, c.get("owner").sellerId, input, now(), actor(c.get("owner"))));
  });

  /** Requests waiting for an answer also show how the buyer kept earlier dates (M77). The buyer's own page never does. */
  o.get("/api/owner/installments", async c => {
    const { sellerId } = c.get("owner");
    const [plans, promises] = await Promise.all([listPlans(db, sellerId), promiseHistory(db, sellerId, today())]);
    return c.json(plans.map((p) => ({
      ...p, schedule: p.schedule.map((s) => ({ ...s, state: stepState(p.status, s, today()) })),
      ...(p.status === "pending" && p.proposedBy === "buyer" ? { promises: promises.get(p.buyer) ?? NO_PROMISES } : {}),
    })));
  });
  o.get("/api/owner/installments/bills", async (c) => {
    const q = z.object({ q: z.string().trim().max(80).default(""), id: idParam.optional() }).parse(c.req.query());
    return c.json(await billsForPlan(db, c.get("owner").sellerId, q.q, q.id));
  });
  o.post("/api/owner/installments", async (c) => {
    const body = z.object({
      invoice: z.number().int().positive(), agreed: z.boolean(),
      dates: z.array(z.string().max(10)).max(MAX_INSTALLMENTS), amounts: z.array(z.string().trim().max(20)).max(MAX_INSTALLMENTS),
    }).strict().parse(await c.req.json());
    return c.json(await offerPlan(db, c.get("owner").sellerId, { ...body, amounts: body.amounts.map((a) => a.replace(/[₹,\s]/g, "")) }, now(), actor(c.get("owner"))));
  });
  o.post("/api/owner/installments/:id/cancel", async (c) => {
    await cancelPlan(db, c.get("owner").sellerId, idParam.parse(c.req.param("id")), now(), actor(c.get("owner")));
    return c.json({ ok: true });
  });
  /** What a requested plan does to the owner's cash. Needs both rights: to decide on plans, and to see cash. */
  o.get("/api/owner/installments/:id/cash", async (c) => {
    c.header("Cache-Control", "private, no-store");
    const me = c.get("owner");
    if (!can(me.role, "cashRead")) return refuse(c);
    const q = z.object({ first: z.string().trim().max(20), date1: z.string().max(10), date2: z.string().max(10) }).partial().parse(c.req.query());
    const own = q.first && q.date1 && q.date2 ? { first: q.first.replace(/[₹,\s]/g, ""), dates: [q.date1, q.date2] } : undefined;
    return c.json(await getPlanCash(db, me.sellerId, idParam.parse(c.req.param("id")), today(), own));
  });
  o.post("/api/owner/installments/:id", async c => {
    const body = z.object({ approve: z.boolean(), note: z.string().trim().max(300) }).parse(await c.req.json());
    await reviewPlan(db, c.get("owner").sellerId, idParam.parse(c.req.param("id")), body.approve, body.note, now(), actor(c.get("owner")));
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
    if (body.action==="schedule") return c.json(await scheduleVoice(db,seller,body,now(),opts.voice,actor(c.get("owner"))));
    if (body.action!=="finish") await refuseWhileHeld(db);
    if (body.action==="run") await dispatchVoice(db,seller,now(),opts.voice);
    else await finishVoice(db,seller,body,now(),actor(c.get("owner")));
    return c.json({ok:true});
  });

  o.post("/api/owner/recovery-code", bodyLimit({ maxSize: 1024 }), async (c) => {
    c.header("Cache-Control", "no-store");
    const { pin } = z.object({ pin: z.string().max(8) }).strict().parse(await c.req.json());
    const me = c.get("owner");
    if (me.memberId) throw new RuleError("Only the owner who registered the business has a recovery code.");
    if (!allowTry(me.code)) return c.json({ error: "too_many_attempts", message: "Too many wrong PINs. Wait 10 minutes, then try again." }, 429);
    const made = await replaceRecoveryCode(db, me.sellerId, pin, now());
    if (!made) return c.json({ error: "wrong_pin", message: "The PIN is wrong." }, 400);
    wrongPins.delete(me.code);
    return c.json(made);
  });

  /** M63: what is stored, a copy to take away, and a deletion that can be cancelled. */
  o.get("/api/owner/data", async (c) => {
    c.header("Cache-Control", "private, no-store");
    const me = c.get("owner");
    return c.json({ ...await getDataControls(db, me.sellerId), code: me.code, registered: !me.memberId });
  });
  const pinBody = z.object({ pin: z.string().max(8) });
  /** The PIN is asked for again: a phone left open must not be enough to take everything or to delete it. */
  async function withPin<T>(c: Context<Env>, pin: string, work: (pin: string) => Promise<T | null>): Promise<T | Response> {
    const me = c.get("owner");
    if (me.memberId) throw new RuleError("Only the owner who registered the business can do this.");
    if (!allowTry(me.code)) return c.json({ error: "too_many_attempts", message: "Too many wrong PINs. Wait 10 minutes, then try again." }, 429);
    // A rule is only checked once the PIN was right, so it does not count as a wrong try.
    const done = await work(pin).catch((e) => { if (e instanceof RuleError) wrongPins.delete(me.code); throw e; });
    if (!done) return c.json({ error: "wrong_pin", message: "The PIN is wrong." }, 400);
    wrongPins.delete(me.code);
    return done;
  }
  o.post("/api/owner/data/export", bodyLimit({ maxSize: 1024 }), async (c) => {
    const { pin } = pinBody.strict().parse(await c.req.json());
    const me = c.get("owner");
    const at = now();
    const all = await withPin(c, pin, (p) => exportBusiness(db, me.sellerId, p, at));
    return all instanceof Response ? all : download(c, exportZip(all, at), "application/zip", `${me.code}-records-${istDate(at)}.zip`);
  });
  o.post("/api/owner/data/deletion", bodyLimit({ maxSize: 1024 }), async (c) => {
    const { pin, code } = pinBody.extend({ code: z.string().max(20) }).strict().parse(await c.req.json());
    const booked = await withPin(c, pin, (p) => requestDeletion(db, c.get("owner").sellerId, p, code, now()));
    return booked instanceof Response ? booked : c.json(booked);
  });
  o.post("/api/owner/data/deletion/cancel", async (c) => {
    await cancelDeletion(db, c.get("owner").sellerId, actor(c.get("owner")), now());
    return c.json({ ok: true });
  });

  o.get("/api/owner/integrations", async (c) => {
    c.header("Cache-Control", "private, no-store");
    const seller = c.get("owner").sellerId;
    return c.json({
      integrations: await integrationStatus(db, seller, opts.env ?? {}),
      email: { available: !!opts.email, ...await getEmailSettings(db, seller) },
    });
  });
  /** The owner's own switch for real reminder emails. */
  o.post("/api/owner/email", async (c) => {
    const me = c.get("owner");
    const body = z.object({ enabled: z.boolean(), replyTo: z.string().trim().max(200) }).strict().parse(await c.req.json());
    if (body.enabled && !opts.email) throw new RuleError("Email is not set up on this server yet.");
    await setEmailReminders(db, me.sellerId, body.enabled, body.replyTo || null, actor(me), now());
    return c.json({ ok: true });
  });

  /** Notifications and the calendar only read records; marking as read is the only change. */
  o.get("/api/owner/notices", async (c) => {
    c.header("Cache-Control", "private, no-store");
    return c.json(await getNotices(db, c.get("owner").sellerId, today(), c.get("owner").memberId));
  });
  o.post("/api/owner/notices/read", async (c) => {
    const body = z.object({ keys: z.array(z.string().max(80)).min(1).max(1000), read: z.boolean() }).strict().parse(await c.req.json());
    await markNotices(db, c.get("owner").sellerId, body.keys, body.read, today(), now(), c.get("owner").memberId);
    return c.json({ ok: true });
  });
  o.get("/api/owner/calendar", async (c) => {
    const month = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/).default(today().slice(0, 7)).parse(c.req.query("month"));
    const first = `${month}-01`;
    const next = addDays(first, 31).slice(0, 7);
    const last = addDays(`${next}-01`, -1);
    return c.json({ today: today(), month, first, last, items: await getAgenda(db, c.get("owner").sellerId, today(), first, last), plans: await planDates(db, c.get("owner").sellerId, today(), first, last) });
  });

  o.get("/api/owner/me", (c) => {
    const { sessionVersion: _, tourRole, ...me } = c.get("owner");
    return c.json({ ...me, tourDone: tourRole === me.role, may: (Object.keys(PERMISSIONS) as Permission[]).filter((p) => can(me.role, p)) });
  });
  o.post("/api/owner/me/tour", async (c) => {
    const me = c.get("owner");
    await finishTour(db, me.sellerId, me.memberId, me.role);
    return c.json({ ok: true });
  });
  o.post("/api/owner/me/pin", bodyLimit({ maxSize: 1024 }), async (c) => {
    c.header("Cache-Control", "no-store");
    const body = z.object({ current: z.string().max(8), next: z.string().max(8) }).strict().parse(await c.req.json());
    const me = c.get("owner");
    const key = `#pin:${me.sellerId}:${me.memberId}`;
    if (!allowTry(key)) return c.json({ error: "too_many_attempts", message: "Too many wrong PINs. Wait 10 minutes, then try again." }, 429);
    const changed = me.memberId
      ? await changeOwnPin(db, me.sellerId, me.memberId, body.current, body.next, by(c), now())
      : await changeOwnerPin(db, me.sellerId, body.current, body.next, by(c), now());
    if (!changed) return c.json({ error: "wrong_pin", message: "Your current PIN is wrong." }, 400);
    wrongPins.delete(key);
    const owner = (await getOwner(db, me.sellerId))!;
    return c.json({ token: await signIn(c, me.memberId ? asMember(owner, (await getMember(db, me.sellerId, me.memberId))!) : owner) });
  });

  /** Where this person is signed in (M56). Nobody sees or ends another person's devices, whatever their role. */
  const self = (c: Context<Env>) => { const me = c.get("owner"); return { sellerId: me.sellerId, memberId: me.memberId, version: me.sessionVersion }; };
  o.get("/api/owner/me/devices", async (c) => {
    c.header("Cache-Control", "private, no-store");
    const me = c.get("owner");
    const phone = me.memberId ? (await getMember(db, me.sellerId, me.memberId))!.phone : null;
    return c.json({
      phone,
      // Only the owner who registered has a code, and only they learn whether there is one.
      recoveryCode: me.memberId ? null : await hasRecoveryCode(db, me.sellerId),
      devices: (await listSignIns(db, self(c), now())).map((d) => ({ ...d, here: d.id === c.get("signIn") })),
    });
  });
  o.post("/api/owner/me/devices/end-others", async (c) => c.json({ ended: await endSignIns(db, self(c), { except: c.get("signIn") }, actor(c.get("owner")), now()) }));
  o.post("/api/owner/me/devices/:id/end", async (c) => c.json({ ended: await endSignIns(db, self(c), { id: z.uuid().parse(c.req.param("id")) }, actor(c.get("owner")), now()) }));
  o.post("/api/owner/me/signout", async (c) => c.json({ ended: await endSignIns(db, self(c), { id: c.get("signIn") }, actor(c.get("owner")), now()) }));

  /** Alerts on this browser (M66). Each person decides for themselves. */
  const endpoint = z.string().max(1000).refine((v) => opts.alerts?.allows(v));
  o.get("/api/owner/me/alerts", async (c) => {
    c.header("Cache-Control", "private, no-store");
    return c.json({ key: opts.alerts?.key ?? null, on: await getAlerts(db, c.get("signIn")) });
  });
  o.post("/api/owner/me/alerts", bodyLimit({ maxSize: 2048 }), async (c) => {
    const body = z.object({ endpoint, from: z.number().int().min(0).max(23), to: z.number().int().min(1).max(24) }).strict().refine((b) => b.from < b.to).parse(await c.req.json());
    await saveAlerts(db, self(c), c.get("signIn"), body, now());
    return c.json({ ok: true });
  });
  o.post("/api/owner/me/alerts/keep", bodyLimit({ maxSize: 2048 }), async (c) =>
    c.json({ on: await keepAlerts(db, self(c), c.get("signIn"), z.object({ endpoint }).strict().parse(await c.req.json()).endpoint) }));
  o.post("/api/owner/me/alerts/stop", async (c) => { await stopAlerts(db, c.get("signIn")); return c.json({ ok: true }); });
  o.get("/api/owner/notices/latest", async (c) => {
    c.header("Cache-Control", "private, no-store");
    return c.json({ items: await lastAlert(db, self(c), c.get("signIn"), now()) });
  });

  /** The team (M49). The owner who registered is shown first and cannot be changed or removed here. */
  o.get("/api/owner/team", async (c) => {
    const me = c.get("owner");
    return c.json({ owner: { name: me.ownerName }, me: me.memberId, team: await listTeam(db, me.sellerId), invites: await listInvites(db, me.sellerId, now()) });
  });
  o.post("/api/owner/team", bodyLimit({ maxSize: 2048 }), async (c) => {
    const me = c.get("owner");
    const body = z.object({ name: oneLine(80), phone: z.string().max(40), role: teamRole, pin: z.string().max(8) }).strict().parse(await c.req.json());
    const phone = parseLoosePhone(body.phone);
    if (!phone) throw new RuleError("Enter a 10-digit mobile number.");
    return c.json({ id: await addMember(db, me.sellerId, { ...body, phone }, by(c), now()) });
  });
  /** The code is in this answer and nowhere else. */
  o.post("/api/owner/team/invites", bodyLimit({ maxSize: 1024 }), async (c) => {
    c.header("Cache-Control", "no-store");
    const me = c.get("owner");
    const { role } = z.object({ role: teamRole }).strict().parse(await c.req.json());
    const code = randomCode(2);
    const made = await createInvite(db, me.sellerId, role, inviteDigest(me.code, code), by(c), now());
    return c.json({ ...made, role, code, business: me.code, businessName: me.legalName });
  });
  o.post("/api/owner/team/invites/:id/cancel", async (c) => {
    const me = c.get("owner");
    await cancelInvite(db, me.sellerId, idParam.parse(c.req.param("id")), actor(me), now());
    return c.json({ ok: true });
  });
  const person = (c: Context<Env>) => {
    const id = idParam.parse(c.req.param("id"));
    // Otherwise an owner could shut themselves out by mistake.
    if (id === c.get("owner").memberId) throw new RuleError("You cannot change or remove yourself. Ask another owner.");
    return id;
  };
  o.post("/api/owner/team/:id", async (c) => {
    const { role } = z.object({ role: teamRole }).strict().parse(await c.req.json());
    await setMemberRole(db, c.get("owner").sellerId, person(c), role, by(c), now());
    return c.json({ ok: true });
  });
  o.post("/api/owner/team/:id/pin", bodyLimit({ maxSize: 1024 }), async (c) => {
    const { pin } = z.object({ pin: z.string().max(8) }).strict().parse(await c.req.json());
    await resetMemberPin(db, c.get("owner").sellerId, person(c), pin, by(c), now());
    return c.json({ ok: true });
  });
  o.post("/api/owner/team/:id/remove", async (c) => {
    await removeMember(db, c.get("owner").sellerId, person(c), by(c), now());
    return c.json({ ok: true });
  });

  o.get("/api/owner/overview", async (c) => c.json({ ...await getOwnerOverview(db, c.get("owner").sellerId, today()), service: await ownerNotices(db), records: await dataNotices(db, c.get("owner").sellerId) }));

  o.get("/api/owner/menu", async (c) => {
    const { sellerId, memberId, role } = c.get("owner");
    const [work, notices, changes, proofs] = await Promise.all([
      openWork(db, sellerId), getNotices(db, sellerId, today(), memberId), can(role, "approve") ? listBuyerChanges(db, sellerId) : [], countWaitingProofs(db, sellerId)]);
    return c.json({ calls: work.openTasks, disputes: work.openDisputes, unread: notices.unread, buyerChanges: changes.length, paymentProofs: proofs });
  });

  const history = (c: Context<Env>, limit: number) => getHistory(db, c.get("owner").sellerId, { ...historyQ.parse(c.req.query()), limit });
  o.get("/api/owner/history", async (c) => {
    c.header("Cache-Control", "private, no-store");
    const { rows, more } = await history(c, 50);
    // Only what the page shows: the stored values can hold more than the owner's screen needs.
    return c.json({ more, items: rows.map(({ actor: who, action, payload, ...r }) => ({
      ...r, who: historyActor(who), group: historyLine(action)[0],
      text: { en: describeHistory(action, payload, "en"), hi: describeHistory(action, payload, "hi"), gu: describeHistory(action, payload, "gu") } })) });
  });
  o.get("/api/owner/history/csv", async (c) => download(c, historyCsv((await history(c, HISTORY_CSV_ROWS)).rows), "text/csv; charset=utf-8", `change-history-${today()}.csv`));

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
  /** What a new order does to the credit limit and to cash. Needs both rights. */
  o.get("/api/owner/credit/:code/order", async (c) => {
    c.header("Cache-Control", "private, no-store");
    const me = c.get("owner");
    if (!can(me.role, "cashRead")) return refuse(c);
    const text = z.string().trim().max(22), date = z.string().max(10);
    const q = z.object({ order: text, cost: text, costOn: date, restOn: date, advance: text.optional(), advanceOn: date.optional() }).parse(c.req.query());
    return c.json(await getOrderCash(db, me.sellerId, buyerCode.parse(c.req.param("code")), today(), q));
  });
  o.post("/api/owner/credit/:code", async c => {
    const body = z.object({ limitPaise: z.number().int().nonnegative().max(99_999_999_999_999).nullable() }).parse(await c.req.json());
    await setCreditLimit(db, c.get("owner").sellerId, buyerCode.parse(c.req.param("code")), body.limitPaise, now(), actor(c.get("owner")));
    return c.json({ ok: true });
  });

  o.get("/api/owner/buyers", async (c) => {
    const { sellerId } = c.get("owner");
    const [buyers, changes] = await Promise.all([getOwnerBuyers(db, sellerId, today(), can(c.get("owner").role, "bills")), listBuyerChanges(db, sellerId)]);
    return c.json({ buyers, changes });
  });

  o.get("/api/owner/buyers/:code", async (c) => {
    c.header("Cache-Control", "private, no-store");
    const { sellerId, role } = c.get("owner"), code = buyerCode.parse(c.req.param("code"));
    const [profile, changes] = await Promise.all([getBuyerProfile(db, sellerId, code, today()), listBuyerChanges(db, sellerId, code)]);
    const business = role === "OWNER" ? await readBusiness(db, sellerId, code) : undefined;
    const advice = can(role, "collect") ? (await contactAdvice(db, sellerId, now(), [profile.buyer.code])).get(profile.buyer.code) : undefined;
    return c.json({ ...profile, advice, canCall: !!advice?.callAllowed, business, changes, ...(can(role, "creditRead") ? {} : { credit: null }) });
  });

  o.get("/api/owner/buyers/:code/identity", async c => {
    c.header("Cache-Control", "private, no-store");
    return c.json(await buyerIdentity(db, c.get("owner").sellerId, buyerCode.parse(c.req.param("code")), now()));
  });
  /** M97: who they are, how they paid, what to check and what terms fit. For the owner only. */
  o.get("/api/owner/buyers/:code/passport", async c => {
    c.header("Cache-Control", "private, no-store");
    return c.json(await buyerPassport(db, c.get("owner").sellerId, buyerCode.parse(c.req.param("code")), now()));
  });
  const reviewState = z.enum(["open", "reviewing", "resolved", "dismissed"]);
  o.post("/api/owner/reviews/:id", bodyLimit({ maxSize: 2048 }), async c => {
    const me = c.get("owner");
    const { from, to, note } = z.object({ from: reviewState, to: reviewState, note: z.string().max(1000).optional() }).strict().parse(await c.req.json());
    await answerReview(db, me.sellerId, idParam.parse(c.req.param("id")), from, to, note ?? null, actor(me), now());
    return c.json({ ok: true });
  });
  const version = z.number().int().positive();
  const identityInput = z.discriminatedUnion("source", [
    z.object({ version, source: z.enum(["gst", "pan"]), outcome: z.enum(["checked", "mismatch", "unavailable"]) }).strict(),
    z.object({ version, source: z.literal("comparison"), pan: z.string().trim().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/) }).strict(),
    z.object({ version, source: z.literal("duplicate"), other: buyerCode, otherVersion: version }).strict(),
  ]);
  o.post("/api/owner/buyers/:code/identity", bodyLimit({ maxSize: 512 }), async c => {
    c.header("Cache-Control", "private, no-store");
    const input = identityInput.safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.json({ error: "invalid", message: "Check the identity review fields." }, 400);
    const me = c.get("owner");
    const result = await recordIdentity(db, me.sellerId, buyerCode.parse(c.req.param("code")), input.data, actor(me), now());
    return c.json({ result });
  });

  o.post("/api/owner/buyers/:code/check-pan", bodyLimit({ maxSize: 256 }), async (c) => {
    c.header("Cache-Control", "private, no-store");
    const input = z.object({ pan: z.string().trim().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/) }).strict().safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.json({ error: "invalid", message: "Check the PAN format." }, 400);
    const result = await compareBuyerPan(db, c.get("owner").sellerId, buyerCode.parse(c.req.param("code")), input.data.pan);
    return c.json({ result });
  });

  o.post("/api/owner/buyers", bodyLimit({ maxSize: 8192 }), async (c) => {
    const me = c.get("owner");
    const body = readOwnerDetails(await c.req.json());
    if ("business" in body && me.role !== "OWNER" && Object.keys(body.business).length) return refuse(c);
    if ("message" in body) return c.json({ error: "invalid", message: body.message }, 400);
    const { name } = body.details;
    if (!name) return c.json({ error: "invalid", message: "Enter the buyer's name." }, 400);
    return c.json({ code: await createBuyer(db, me.sellerId, { ...body.details, name }, actor(me), now(), body.business) }, 201);
  });
  // M84: one form for a buyer's details, and the owner's answer to details that came from a file or the books.
  o.post("/api/owner/buyers/:code/details", bodyLimit({ maxSize: 8192 }), async (c) => {
    const me = c.get("owner");
    const body = readOwnerDetails(await c.req.json());
    if ("business" in body && me.role !== "OWNER" && Object.keys(body.business).length) return refuse(c);
    if ("message" in body) return c.json({ error: "invalid", message: body.message }, 400);
    return c.json({ changed: await setBuyerDetails(db, me.sellerId, buyerCode.parse(c.req.param("code")), body.details, actor(me), now(), body.business) });
  });
  o.post("/api/owner/buyer-changes/:id", async (c) => {
    const me = c.get("owner");
    const body = z.object({ use: z.boolean(), value: z.string().min(1).max(500) }).strict().parse(await c.req.json());
    await answerBuyerChange(db, me.sellerId, idParam.parse(c.req.param("id")), body.use, body.value, actor(me), now());
    return c.json({ ok: true });
  });

  /** Codes that let a buyer see their own history (M59). The code is in this answer and nowhere else. */
  o.get("/api/owner/buyers/:code/access", async (c) => c.json({ access: await listBuyerAccess(db, c.get("owner").sellerId, buyerCode.parse(c.req.param("code")), now()) }));
  o.post("/api/owner/buyers/:code/access", async (c) => {
    c.header("Cache-Control", "no-store");
    const me = c.get("owner");
    const { payToken, ...made } = await issueBuyerCode(db, me.sellerId, buyerCode.parse(c.req.param("code")), buyerDigest(authSecret), by(c), now());
    return c.json({ ...made, link: `${opts.publicBaseUrl.replace(/\/$/, "")}/b/${payToken}/history`, businessName: me.legalName });
  });
  o.post("/api/owner/buyers/:code/access/:id/end", async (c) => {
    const me = c.get("owner");
    await endBuyerAccess(db, me.sellerId, buyerCode.parse(c.req.param("code")), idParam.parse(c.req.param("id")), actor(me), now());
    return c.json({ ok: true });
  });

  o.post("/api/owner/buyers/:code/contact", async (c) => {
    const body = contactBody.parse(await c.req.json());
    const me = c.get("owner");
    if (body.phone !== undefined) {
      const phone = parseLoosePhone(body.phone);
      if (!phone) return c.json({ error: "invalid_phone", message: "Enter a 10-digit phone number." }, 400);
      body.phone = phone;
    }
    await setBuyerContactPreference(db, me.sellerId, buyerCode.parse(c.req.param("code")), body, actor(me), now());
    return c.json({ ok: true });
  });

  o.get("/api/owner/tasks", async (c) => {
    const { sellerId, role } = c.get("owner");
    const at = now();
    const tasks = await getOwnerTasks(db, sellerId);
    const advice = await contactAdvice(db, sellerId, at, [...new Set(tasks.map(t => t.buyerCode))]);
    const offers = can(role, "collect") ? await getTaskWhatsAppOffers(db, sellerId, istDate(at), opts.publicBaseUrl, advice, true) : null;
    return c.json({ tasks: tasks.map(({ callEligible, ...t }) => {
      const a = advice.get(t.buyerCode);
      return { ...t, advice: a, canCall: Boolean(offers && callEligible && a?.callAllowed),
        whatsapp: offers?.get(t.buyerCode) ?? { blocked: "nothing_overdue" } };
    }) });
  });

  // A rendered task can go stale. Re-read the seller's task, bill and contact rules at handoff.
  o.post("/api/owner/tasks/:id/contact", async (c) => {
    const { sellerId } = c.get("owner");
    const id = idParam.parse(c.req.param("id"));
    const { channel } = z.object({ channel: z.enum(["call", "whatsapp"]) }).parse(await c.req.json());
    const at = now();
    const task = (await getOwnerTasks(db, sellerId)).find(t => t.reminderId === id);
    if (task) {
      const advice = await contactAdvice(db, sellerId, at, [task.buyerCode]);
      if (channel === "call") {
        if (task.callEligible && task.buyerPhone && advice.get(task.buyerCode)?.callAllowed)
          return c.json({ url: "tel:" + task.buyerPhone });
      } else {
        const offers = await getTaskWhatsAppOffers(db, sellerId, istDate(at), opts.publicBaseUrl, advice);
        const offer = offers.get(task.buyerCode);
        if (offer && "url" in offer) return c.json(offer);
      }
    }
    return c.json({ error: "contact_unavailable" }, 409);
  });

  o.post("/api/owner/tasks/:id/done", async (c) => {
    const body = taskBody.parse(await c.req.json());
    const me = c.get("owner");
    await completeOwnerTask(db, me.sellerId, idParam.parse(c.req.param("id")), body.note, actor(me), now());
    return c.json({ ok: true });
  });

  /** Will the owner run short of cash, when, and whom to call. */
  o.get("/api/owner/cash", async (c) => {
    const { sellerId, role } = c.get("owner"), at = now();
    const view = await getCashView(db, sellerId, istDate(at));
    const codes = view.forecast?.shortfall?.canHelp.map(b => b.buyerCode) ?? [];
    if (!can(role, "collect") || !codes.length) return c.json(view);
    const advice = await contactAdvice(db, sellerId, at, codes);
    return c.json({ ...view, callable: codes.filter(code => advice.get(code)?.callAllowed) });
  });

  /** Runs a change to the owner's cash figures; a typing mistake comes back as one sentence. */
  const cashChange = async (c: Context<Env>, change: (me: SignedIn) => Promise<void>) => {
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

  /** M54: how often the late-payment score would have been right on this business's past bills. */
  o.get("/api/owner/prediction", async (c) => c.json(await getPredictionCheck(db, c.get("owner").sellerId, today())));

  o.get("/api/owner/cash-cycle", async (c) => c.json({
    ...await getCashCycle(db, c.get("owner").sellerId, today()), story: await getCashStory(db, c.get("owner").sellerId, today()),
  }));

  /**
   * "Send due reminders now": the same run as the schedule (fresh scores, then every contact rule:
   * hours, working days, caps per buyer, opt-outs, consent). Outside hours nothing goes out and the
   * answer says when it will. Messages go to the mock outbox until a WhatsApp/SMS provider is set up.
   */
  o.post("/api/owner/reminders/run", async (c) => {
    await refuseWhileHeld(db);
    return c.json(await runRemindersFor(db, c.get("owner").sellerId, now(), memoryOutbox(), opts.publicBaseUrl, opts.voice, opts.email));
  });

  /** Setup (M51): answers become proposed rules. Only the last call saves anything. */
  o.get("/api/owner/setup", async (c) => c.json(await getSetup(db, c.get("owner").sellerId)));
  o.post("/api/owner/setup/preview", async (c) => c.json(await previewSetup(db, c.get("owner").sellerId, setupAnswersSchema.parse(await c.req.json()))));
  o.post("/api/owner/setup", async (c) => {
    const me = c.get("owner");
    return c.json(await approveSetup(db, me.sellerId, setupAnswersSchema.parse(await c.req.json()), actor(me), now()));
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

  /** What happened to each reminder and call (M57). */
  o.get("/api/owner/deliveries", async (c) => {
    const { q, group } = z.object({ q: z.string().max(100).optional(), group: z.enum(DELIVERY_GROUPS).optional() }).parse({ q: c.req.query("q"), group: c.req.query("group") || undefined });
    return c.json(await listDeliveries(db, c.get("owner").sellerId, now(), { q, group }));
  });
  o.post("/api/owner/deliveries/:id/retry", async (c) => {
    await refuseWhileHeld(db);
    const me = c.get("owner");
    await retryDelivery(db, me.sellerId, idParam.parse(c.req.param("id")), actor(me), now());
    return c.json({ ok: true });
  });

  /** One bill typed by the owner, and corrections to an unpaid one (M43). */
  o.post("/api/owner/bills", async (c) => {
    const me = c.get("owner");
    const { submission, ...bill } = newBillBody.parse(await c.req.json());
    return c.json(await createBill(db, me.sellerId, bill, submission, today(), actor(me)));
  });
  o.get("/api/owner/bills/:id", async (c) => {
    const { sellerId } = c.get("owner");
    const id = idParam.parse(c.req.param("id"));
    return c.json({ ...(await getOwnerBill(db, sellerId, id)), payments: await getBillPayments(db, sellerId, id) });
  });
  /** Cash, or a transfer seen in the bank account (M58). */
  o.post("/api/owner/bills/:id/payments", async (c) => {
    const me = c.get("owner");
    const { submission, amount, received: _, ...p } = paymentBody.parse(await c.req.json());
    const paise = Math.round(amount * 100);
    if (paise <= 0) throw new RuleError("Enter an amount above zero.");
    return c.json(await recordPayment(db, opts.gateway, me.sellerId, idParam.parse(c.req.param("id")), { ...p, paise }, submission, today(), actor(me), now()));
  });
  /** M86: proof a buyer sent of a payment made outside the link. Only this answer records the money. */
  o.get("/api/owner/payment-proofs", async (c) => c.json({ today: today(), proofs: await listPaymentProofs(db, c.get("owner").sellerId) }));
  o.get("/api/owner/payment-proofs/:id/file", async (c) => {
    const id = idParam.parse(c.req.param("id"));
    return proofFile(await readPaymentProof(db, c.get("owner").sellerId, id), `payment-${id}`);
  });
  o.post("/api/owner/payment-proofs/:id/verify", async (c) => {
    const me = c.get("owner");
    const { amount, received: _, ...p } = proofPaymentBody.parse(await c.req.json());
    return c.json(await verifyPaymentProof(db, opts.gateway, me.sellerId, idParam.parse(c.req.param("id")), { ...p, paise: Math.round(amount * 100) }, paymentSign(authSecret), today(), actor(me), now()));
  });
  o.post("/api/owner/payment-proofs/:id/refuse", async (c) => {
    const me = c.get("owner");
    const { answer } = z.object({ answer: z.string().max(400) }).strict().parse(await c.req.json());
    await refusePaymentProof(db, me.sellerId, idParam.parse(c.req.param("id")), answer, actor(me), now());
    return c.json({ ok: true });
  });
  o.post("/api/owner/payments/:id/undo", async (c) => {
    const me = c.get("owner");
    const { reason } = z.object({ reason: z.string().max(300) }).parse(await c.req.json());
    return c.json(await undoPayment(db, me.sellerId, idParam.parse(c.req.param("id")), reason, today(), actor(me), now()));
  });
  /** Suggests a bill for each deposit on a bank statement. Saves nothing. */
  o.post("/api/owner/payments/statement/preview", async (c) => {
    const body = upload.parse(await c.req.json());
    return c.json(await previewStatement(db, c.get("owner").sellerId, await readTable(Buffer.from(body.data, "base64")), today()));
  });
  /** Records the deposits that were confirmed. The file is read again, so amounts and dates are the bank's. */
  o.post("/api/owner/payments/statement", async (c) => {
    const me = c.get("owner");
    const raw = await c.req.json();
    const body = upload.parse(raw);
    const { lines } = z.object({
      lines: z.array(z.object({ key: z.string().max(80), allocations: z.array(allocation).min(1).max(50) })).min(1).max(2000),
    }).parse(raw);
    return c.json(await recordStatement(db, opts.gateway, me.sellerId, await readTable(Buffer.from(body.data, "base64")), lines, today(), actor(me), now()));
  });
  o.post("/api/owner/bills/:id/correct", async (c) => {
    const me = c.get("owner");
    const body = correctionBody.parse(await c.req.json());
    return c.json(await correctBill(db, opts.gateway, me.sellerId, idParam.parse(c.req.param("id")), body, today(), actor(me), now()));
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
    // The business's usual credit days and language, until this file or its remembered layout says otherwise.
    const { creditDays, language } = (await loadSellerSettings(db, sellerId)).billing;
    const options = body.options ?? { ...(creditDays !== null ? { creditDays } : {}), ...(language ? { language } : {}), ...layout?.options };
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
      return c.json({ ...result, buyerChanges: (await listBuyerChanges(db, me.sellerId)).length });
    } catch (e) {
      if (e instanceof RuleError) return c.json({ error: "bad_file", message: e.message }, 400);
      throw e;
    }
  });

  // M64: what this month used, the owner's limits and the plan.
  o.get("/api/owner/usage", async (c) => c.json(await getUsage(db, c.get("owner").sellerId, now())));
  o.post("/api/owner/usage/limits", async (c) => {
    const limit = z.number().int().min(0).max(100_000).nullable();
    const body = z.object({ callsOn: z.boolean(), calls: limit, emails: limit }).strict().parse(await c.req.json());
    await setUsageLimits(db, c.get("owner").sellerId, body, actor(c.get("owner")), now());
    return c.json({ ok: true });
  });
  o.post("/api/owner/usage/plan", async (c) => {
    const body = z.object({ plan: z.enum(["PILOT", "STARTER", "GROWTH"]), price: z.number() }).strict().parse(await c.req.json());
    await agreePlan(db, c.get("owner").sellerId, body.plan, body.price, actor(c.get("owner")), now());
    return c.json({ ok: true });
  });
  o.post("/api/owner/usage/practice", async (c) => {
    const { result } = z.object({ result: z.enum(["paid", "failed"]) }).strict().parse(await c.req.json());
    await practiceCharge(db, c.get("owner").sellerId, result, `practice:${randomUUID()}`, now());
    return c.json({ ok: true });
  });

  // M61: Tally and Zoho Books.
  ownerBooks(o, { db, gateway: opts.gateway, zoho: opts.zoho, now, publicBaseUrl: opts.publicBaseUrl, me: (c) => ({ sellerId: c.get("owner").sellerId, actor: actor(c.get("owner")), signIn: c.get("signIn"), by: by(c) }) });
}
