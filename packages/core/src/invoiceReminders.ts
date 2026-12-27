/**
 * M9: follow-ups for MSME invoices.
 *
 * Every rule is checked, every decision explained, and a message blocked only by timing is retried
 * at the next allowed time. The rules fit a business reminding its own customers:
 * - the buyer is a customer the seller wants to keep, so caps count per BUYER, not per invoice,
 *   and all due invoices go out in one message;
 * - WhatsApp business-initiated messages need the recipient's opt-in;
 * - a buyer who replies STOP gets no more reminders; a disputed invoice is held.
 * Times are India Standard Time.
 */
import { formatInr } from "./common";
import type { ReminderTone } from "./invoices";

export type ReminderChannel = "WHATSAPP" | "SMS" | "EMAIL";

export type InvoiceRuleId =
  | "INVOICE_OPEN"
  | "DISPUTE_HOLD"
  | "BUYER_OPTED_OUT"
  | "CHANNEL_CONSENT"
  | "BUSINESS_HOURS"
  | "WORKING_DAY"
  | "FREQUENCY_CAP";

export const INVOICE_RULE_SOURCE: Record<InvoiceRuleId, string> = {
  INVOICE_OPEN: "Seller policy: no reminder for a paid or written-off invoice",
  DISPUTE_HOLD: "Seller policy: hold reminders on an invoice while its dispute is open",
  BUYER_OPTED_OUT: "Buyer asked to stop reminders (STOP)",
  CHANNEL_CONSENT: "WhatsApp Business policy: business-initiated messages need the recipient's opt-in",
  BUSINESS_HOURS: "Seller policy: reminders only in business hours",
  WORKING_DAY: "Seller policy: reminders only on working days",
  FREQUENCY_CAP: "Seller policy: limit on reminders per buyer",
};

export interface InvoiceContactPolicy {
  hours: { start: string; end: string }; // "HH:MM" IST; start inclusive, end exclusive
  /** 0 = Sunday ... 6 = Saturday */
  workingDays: number[];
  capsPerBuyer: { perDay: number; perWeek: number };
}

export const DEFAULT_INVOICE_CONTACT_POLICY: InvoiceContactPolicy = {
  hours: { start: "10:00", end: "19:00" },
  workingDays: [1, 2, 3, 4, 5, 6],
  capsPerBuyer: { perDay: 1, perWeek: 3 },
};

export interface BuyerContactContext {
  optedOut: boolean;
  whatsappOptIn: boolean;
  hasEmail: boolean;
  /** Times of messages already sent to this buyer in the last 7 days (any channel). */
  recentSends: Date[];
}

export interface InvoiceCheck {
  rule: InvoiceRuleId;
  passed: boolean;
  detail: string;
  source: string;
}

export interface BuyerReminderDecision {
  allowed: boolean;
  checks: InvoiceCheck[];
  blockedBy: InvoiceRuleId[];
  /** Earliest retry when only timing rules block; null when allowed or blocked for another reason. */
  nextAllowedAt: Date | null;
}

// ---------- IST time helpers ----------
const IST_MIN = 330;
const DAY_MS = 86_400_000;
const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h! * 60 + m!;
};
const istShift = (d: Date) => new Date(d.getTime() + IST_MIN * 60_000);
const istDateOf = (d: Date) => istShift(d).toISOString().slice(0, 10);
const istMinute = (d: Date) => {
  const s = istShift(d);
  return s.getUTCHours() * 60 + s.getUTCMinutes();
};
const istWeekday = (d: Date) => istShift(d).getUTCDay();
const istAt = (date: string, minute: number) => new Date(Date.parse(`${date}T00:00:00Z`) + (minute - IST_MIN) * 60_000);
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

const TIMING: InvoiceRuleId[] = ["BUSINESS_HOURS", "WORKING_DAY", "FREQUENCY_CAP"];

/** Buyer-level rules for sending one reminder message on a channel at a time. */
export function evaluateBuyerReminder(
  channel: ReminderChannel | "VOICE",
  at: Date,
  ctx: BuyerContactContext,
  policy: InvoiceContactPolicy = DEFAULT_INVOICE_CONTACT_POLICY,
): BuyerReminderDecision {
  const checks: InvoiceCheck[] = [];
  const check = (rule: InvoiceRuleId, passed: boolean, detail: string) =>
    checks.push({ rule, passed, detail, source: INVOICE_RULE_SOURCE[rule] });

  check("BUYER_OPTED_OUT", !ctx.optedOut, ctx.optedOut ? "Buyer opted out of reminders" : "Buyer has not opted out");
  if (channel === "WHATSAPP") {
    check("CHANNEL_CONSENT", ctx.whatsappOptIn, ctx.whatsappOptIn ? "Buyer opted in to WhatsApp" : "No WhatsApp opt-in from this buyer");
  } else if (channel === "EMAIL") {
    check("CHANNEL_CONSENT", ctx.hasEmail, ctx.hasEmail ? "Email address on file" : "No email address on file");
  }

  const start = toMinutes(policy.hours.start);
  const end = toMinutes(policy.hours.end);
  const minute = istMinute(at);
  check("BUSINESS_HOURS", minute >= start && minute < end, `${fmt(minute)} IST; allowed ${policy.hours.start}-${policy.hours.end}`);
  const weekday = istWeekday(at);
  check("WORKING_DAY", policy.workingDays.includes(weekday), `${WEEKDAYS[weekday]} ${policy.workingDays.includes(weekday) ? "is" : "is not"} a working day`);

  const today = istDateOf(at);
  const sentToday = ctx.recentSends.filter((s) => s <= at && istDateOf(s) === today).length;
  const sentWeek = ctx.recentSends.filter((s) => s <= at && at.getTime() - s.getTime() < 7 * DAY_MS).length;
  const { perDay, perWeek } = policy.capsPerBuyer;
  check(
    "FREQUENCY_CAP",
    sentToday < perDay && sentWeek < perWeek,
    `${sentToday}/${perDay} today, ${sentWeek}/${perWeek} in 7 days`,
  );

  const blockedBy = checks.filter((c) => !c.passed).map((c) => c.rule);
  return {
    allowed: blockedBy.length === 0,
    checks,
    blockedBy,
    nextAllowedAt: blockedBy.length ? nextAllowed(channel, at, ctx, policy, blockedBy) : null,
  };
}

function nextAllowed(
  channel: ReminderChannel | "VOICE",
  at: Date,
  ctx: BuyerContactContext,
  policy: InvoiceContactPolicy,
  blockedBy: InvoiceRuleId[],
): Date | null {
  if (!blockedBy.every((r) => TIMING.includes(r))) return null;
  const start = toMinutes(policy.hours.start);
  const today = istDateOf(at);
  for (let i = 0; i < 15; i++) {
    if (i === 0 && istMinute(at) >= start) continue;
    const candidate = istAt(addDays(today, i), start);
    const retry = evaluateBuyerReminder(channel, candidate, ctx, policy);
    if (retry.allowed) return candidate;
  }
  return null;
}

/** Picks the channel: WhatsApp with opt-in, else SMS. Email only when that is all there is. */
export function chooseChannel(ctx: { whatsappOptIn: boolean; hasPhone: boolean; hasEmail: boolean }): ReminderChannel {
  if (ctx.whatsappOptIn && ctx.hasPhone) return "WHATSAPP";
  if (ctx.hasPhone) return "SMS";
  return "EMAIL";
}

/** Invoice-level rules: which of a buyer's due invoices may appear in the message. */
export function splitInvoicesForReminder<T extends { id: number; status: string }>(
  invoices: T[],
): { sendable: T[]; held: Array<{ invoice: T; check: InvoiceCheck }> } {
  const sendable: T[] = [];
  const held: Array<{ invoice: T; check: InvoiceCheck }> = [];
  for (const inv of invoices) {
    if (inv.status === "paid" || inv.status === "written_off") {
      held.push({ invoice: inv, check: { rule: "INVOICE_OPEN", passed: false, detail: `Invoice ${inv.status.replace("_", " ")}`, source: INVOICE_RULE_SOURCE.INVOICE_OPEN } });
    } else if (inv.status === "disputed") {
      held.push({ invoice: inv, check: { rule: "DISPUTE_HOLD", passed: false, detail: "Invoice disputed", source: INVOICE_RULE_SOURCE.DISPUTE_HOLD } });
    } else {
      sendable.push(inv);
    }
  }
  return { sendable, held };
}

const TONE_RANK: Record<ReminderTone, number> = { FRIENDLY: 0, FIRM: 1, STATUTORY: 2, ESCALATE: 3 };
/** The strongest tone among the due steps decides the message (escalation is never sent to a buyer). */
export function strongestTone(tones: ReminderTone[]): Exclude<ReminderTone, "ESCALATE"> {
  const buyerTones = tones.filter((t): t is Exclude<ReminderTone, "ESCALATE"> => t !== "ESCALATE");
  return buyerTones.reduce<Exclude<ReminderTone, "ESCALATE">>((a, b) => (TONE_RANK[b] > TONE_RANK[a] ? b : a), "FRIENDLY");
}

// ---------- message text ----------

export type MessageLanguage = "en" | "hi" | "gu";

export interface ReminderMessageInput {
  language: string; // buyer's preferred language; unsupported ones fall back to English
  tone: Exclude<ReminderTone, "ESCALATE">;
  contactName: string | null;
  buyerName: string;
  sellerName: string;
  asOf: string;
  invoices: Array<{ number: string; outstanding: number; dueDate: string }>;
  payUrl: string;
  /** Email has a link to stop reminders. Without one the buyer is asked to reply STOP. */
  stopUrl?: string;
  /** Add the MSMED / s.43B(h) lines (only for a STATUTORY message from an eligible seller). */
  statutory: { msmed: boolean; s43bh: boolean };
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmt = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

const TEXT: Record<MessageLanguage, {
  date: (iso: string) => string;
  line: (no: string, amt: string, date: string, overdueDays: number) => string;
  greet: (name: string) => string;
  friendly: (seller: string) => string;
  firm: (seller: string) => string;
  total: (amt: string) => string;
  payFriendly: (url: string) => string;
  payFirm: (url: string) => string;
  msmed: string;
  s43bh: string;
  alreadyPaid: string;
  stop: string;
  stopLink: (url: string) => string;
  subject: (seller: string, overdue: boolean) => string;
  revise: (bill: string, first: string, firstDate: string, second: string, secondDate: string) => string;
}> = {
  en: {
    date: (iso) => {
      const [y, m, d] = iso.split("-");
      return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`;
    },
    line: (no, amt, date, od) =>
      `- Invoice ${no}: ₹${amt}, due ${date} (${od > 0 ? `${od} day${od === 1 ? "" : "s"} overdue` : od === 0 ? "due today" : `due in ${-od} day${od === -1 ? "" : "s"}`})`,
    greet: (n) => `Namaste ${n},`,
    friendly: (s) => `a reminder from ${s} about the invoice(s) below.`,
    firm: (s) => `payment to ${s} is overdue for the invoice(s) below.`,
    total: (a) => `Total: ₹${a}`,
    payFriendly: (u) => `Pay by UPI here: ${u}`,
    payFirm: (u) => `Please pay here: ${u} or reply with the date you will pay.`,
    msmed:
      "Under the MSMED Act 2006 (s.15), a registered micro or small supplier must be paid within 45 days of acceptance; after that, s.16 provides for compound interest at three times the RBI bank rate.",
    s43bh: "Under s.37(2)(g) of the Income-tax Act 2025 (earlier s.43B(h)), a late payment to a micro or small supplier is deductible only in the year it is paid.",
    alreadyPaid: "Already paid? Please ignore this message.",
    stop: "Reply STOP to stop reminders.",
    stopLink: (u) => `Stop reminders: ${u}`,
    subject: (s, late) => (late ? `Payment overdue: ${s}` : `Payment reminder from ${s}`),
    revise: (bill, a, on, b, by) => `Could you pay ₹${a} by ${on} and ₹${b} by ${by} for ${bill}? If that works, please send the new plan through your payment link.`,
  },
  hi: {
    date: (iso) => iso.split("-").reverse().join("-"),
    line: (no, amt, date, od) =>
      `- बिल ${no}: ₹${amt}, देय तिथि ${date} (${od > 0 ? `${od} दिन बकाया` : od === 0 ? "आज देय" : `${-od} दिन में देय`})`,
    greet: (n) => `नमस्ते ${n},`,
    friendly: (s) => `${s} की ओर से नीचे दिए गए बिल के भुगतान का अनुस्मारक।`,
    firm: (s) => `${s} के नीचे दिए गए बिल का भुगतान बकाया है।`,
    total: (a) => `कुल: ₹${a}`,
    payFriendly: (u) => `UPI से भुगतान करें: ${u}`,
    payFirm: (u) => `कृपया यहाँ भुगतान करें: ${u} या भुगतान की तारीख बताएं।`,
    msmed:
      "MSMED अधिनियम 2006 (धारा 15) के अनुसार पंजीकृत सूक्ष्म या लघु आपूर्तिकर्ता को स्वीकृति के 45 दिनों के भीतर भुगतान करना होता है; इसके बाद धारा 16 के तहत RBI बैंक दर के तीन गुना पर चक्रवृद्धि ब्याज देय होता है।",
    s43bh: "आयकर अधिनियम 2025 की धारा 37(2)(g) (पहले धारा 43B(h)) के तहत सूक्ष्म या लघु आपूर्तिकर्ता को देर से किए गए भुगतान की कटौती केवल भुगतान वाले वर्ष में मिलती है।",
    alreadyPaid: "भुगतान कर चुके हैं? तो कृपया इस संदेश को अनदेखा करें।",
    stop: "अनुस्मारक बंद करने के लिए STOP लिखें।",
    stopLink: (u) => `अनुस्मारक बंद करें: ${u}`,
    subject: (s, late) => (late ? `भुगतान बकाया: ${s}` : `${s} की ओर से भुगतान अनुस्मारक`),
    revise: (bill, a, on, b, by) => `क्या आप ${bill} के लिए ${on} तक ₹${a} और ${by} तक ₹${b} चुका सकते हैं? अगर यह ठीक है, तो कृपया अपने भुगतान लिंक से नई योजना भेजें।`,
  },
  gu: {
    date: (iso) => iso.split("-").reverse().join("-"),
    line: (no, amt, date, od) =>
      `- બિલ ${no}: ₹${amt}, ચુકવણી તારીખ ${date} (${od > 0 ? `${od} દિવસ મોડું` : od === 0 ? "આજે ચુકવણી" : `${-od} દિવસમાં ચુકવણી`})`,
    greet: (n) => `નમસ્તે ${n},`,
    friendly: (s) => `${s} તરફથી નીચેના બિલની ચુકવણીનું રિમાઇન્ડર.`,
    firm: (s) => `${s} ના નીચેના બિલની ચુકવણી બાકી છે.`,
    total: (a) => `કુલ: ₹${a}`,
    payFriendly: (u) => `UPI થી ચુકવણી કરો: ${u}`,
    payFirm: (u) => `કૃપા કરીને અહીં ચુકવણી કરો: ${u} અથવા ચુકવણીની તારીખ જણાવો.`,
    msmed:
      "MSMED અધિનિયમ 2006 (કલમ 15) મુજબ નોંધાયેલ સૂક્ષ્મ અથવા લઘુ સપ્લાયરને સ્વીકૃતિના 45 દિવસમાં ચુકવણી કરવી પડે છે; ત્યાર પછી કલમ 16 હેઠળ RBI બેંક દરના ત્રણ ગણા દરે ચક્રવૃદ્ધિ વ્યાજ લાગુ પડે છે.",
    s43bh: "આવકવેરા અધિનિયમ 2025 ની કલમ 37(2)(g) (અગાઉ કલમ 43B(h)) હેઠળ સૂક્ષ્મ અથવા લઘુ સપ્લાયરને મોડી ચુકવણીની કપાત ફક્ત ચુકવણીના વર્ષમાં મળે છે.",
    alreadyPaid: "ચુકવણી થઈ ગઈ હોય તો આ સંદેશ અવગણશો.",
    stop: "રિમાઇન્ડર બંધ કરવા STOP લખો.",
    stopLink: (u) => `રિમાઇન્ડર બંધ કરો: ${u}`,
    subject: (s, late) => (late ? `ચુકવણી બાકી: ${s}` : `${s} તરફથી ચુકવણીનું રિમાઇન્ડર`),
    revise: (bill, a, on, b, by) => `શું તમે ${bill} માટે ${on} સુધીમાં ₹${a} અને ${by} સુધીમાં ₹${b} ચૂકવી શકો? જો આ બરાબર હોય, તો કૃપા કરીને તમારી ચુકવણી લિંકથી નવી યોજના મોકલો.`,
  },
};

export function messageLanguage(preferred: string): MessageLanguage {
  return preferred === "hi" || preferred === "gu" ? preferred : "en";
}

/** Asks a buyer to send their installment request again with other amounts or dates. */
export function renderPlanRequest(m: { language: MessageLanguage; bill: string; split: readonly [{ date: string; paise: number }, { date: string; paise: number }] }): string {
  const t = TEXT[m.language], [a, b] = m.split.map((p) => [(p.paise / 100).toLocaleString("en-IN", { minimumFractionDigits: p.paise % 100 ? 2 : 0 }), t.date(p.date)]) as [[string, string], [string, string]];
  return t.revise(m.bill, ...a, ...b);
}

export function renderReminderSubject(m: Pick<ReminderMessageInput, "language" | "tone" | "sellerName">): string {
  return TEXT[messageLanguage(m.language)].subject(m.sellerName, m.tone !== "FRIENDLY");
}

/** Renders the one message a buyer gets for all of its due invoices. */
export function renderReminderMessage(m: ReminderMessageInput): string {
  const t = TEXT[messageLanguage(m.language)];
  const total = m.invoices.reduce((s, i) => s + i.outstanding, 0);
  const lines = m.invoices.map((i) => t.line(i.number, formatInr(i.outstanding), t.date(i.dueDate), daysBetween(i.dueDate, m.asOf)));
  const parts = [
    `${t.greet(m.contactName ?? m.buyerName)} ${m.tone === "FRIENDLY" ? t.friendly(m.sellerName) : t.firm(m.sellerName)}`,
    ...lines,
    t.total(formatInr(total)),
    m.tone === "FRIENDLY" ? t.payFriendly(m.payUrl) : t.payFirm(m.payUrl),
  ];
  if (m.tone === "STATUTORY" && m.statutory.msmed) parts.push(t.msmed);
  if (m.tone === "STATUTORY" && m.statutory.s43bh) parts.push(t.s43bh);
  parts.push(m.stopUrl ? `${t.alreadyPaid}\n\n${t.stopLink(m.stopUrl)}` : `${t.alreadyPaid} ${t.stop}`);
  return parts.join("\n");
}

/** Reads app_settings.invoice_contact_policy; missing or invalid values fall back to the default. */
export function parseInvoiceContactPolicy(value: unknown): InvoiceContactPolicy {
  const d = DEFAULT_INVOICE_CONTACT_POLICY;
  if (!value || typeof value !== "object") return d;
  const v = value as Partial<InvoiceContactPolicy>;
  const hhmm = (x: unknown, fallback: string) => (typeof x === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(x) ? x : fallback);
  const cap = (x: unknown, fallback: number) => (typeof x === "number" && Number.isInteger(x) && x >= 0 ? x : fallback);
  const days = Array.isArray(v.workingDays) && v.workingDays.every((n) => Number.isInteger(n) && n >= 0 && n <= 6)
    ? [...new Set(v.workingDays)]
    : d.workingDays;
  return {
    hours: { start: hhmm(v.hours?.start, d.hours.start), end: hhmm(v.hours?.end, d.hours.end) },
    workingDays: days,
    capsPerBuyer: { perDay: cap(v.capsPerBuyer?.perDay, d.capsPerBuyer.perDay), perWeek: cap(v.capsPerBuyer?.perWeek, d.capsPerBuyer.perWeek) },
  };
}

