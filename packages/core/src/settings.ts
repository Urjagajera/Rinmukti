/**
 * Settings each business can change (no business rule is fixed in code). Three layers:
 * defaults here ← global values in app_settings ← this seller's values in seller_settings.
 *
 * Stored values are read leniently (anything invalid falls back to the layer below), so a bad row
 * never stops reminders. Values the owner submits are checked strictly (sellerSettingsInput), so a
 * mistake is reported instead of silently ignored.
 *
 * Not settings: the MSMED Act terms (45 days, 15 days without a written agreement, interest at 3x
 * the RBI bank rate) and Income Tax s.43B(h). They are the law, not a choice.
 */
import { z } from "zod";
import type { RiskBand } from "./common";
import {
  DEFAULT_LATE_PAY_CONFIG,
  DEFAULT_PLAN_SCHEDULE,
  parseLatePayConfig,
  type LatePayConfig,
  type ReminderTone,
} from "./invoices";
import { DEFAULT_CREDIT_RULES, type CreditRules } from "./credit";
import {
  DEFAULT_INVOICE_CONTACT_POLICY,
  parseInvoiceContactPolicy,
  type InvoiceContactPolicy,
} from "./invoiceReminders";

// ---------------------------------------------------------------------------------------------
// Reminder schedule: which reminder goes out when, per late-payment band.

/** Tones the owner can schedule. STATUTORY is added by law-based rules, not by the schedule. */
export type ScheduledTone = Exclude<ReminderTone, "STATUTORY">;
export interface ScheduleStep {
  /** Days relative to the due date: -3 = three days before, 0 = on the day, 5 = five days after. */
  offsetDays: number;
  tone: ScheduledTone;
}
export type ReminderSchedule = Record<RiskBand, ScheduleStep[]>;

export const DEFAULT_REMINDER_SCHEDULE: ReminderSchedule = DEFAULT_PLAN_SCHEDULE;

const scheduleStep = z.object({
  offsetDays: z.number().int().min(-60).max(180),
  tone: z.enum(["FRIENDLY", "FIRM", "ESCALATE"]),
});
const bandSchedule = z
  .array(scheduleStep)
  .min(1, "at least one reminder")
  .max(10, "at most 10 reminders")
  .refine((xs) => new Set(xs.map((x) => x.offsetDays)).size === xs.length, "two reminders on the same day")
  .transform((xs) => [...xs].sort((a, b) => a.offsetDays - b.offsetDays));
const scheduleSchema = z.object({ LOW: bandSchedule, MEDIUM: bandSchedule, HIGH: bandSchedule });

export function parseReminderSchedule(value: unknown): ReminderSchedule {
  const d = DEFAULT_REMINDER_SCHEDULE;
  if (!value || typeof value !== "object") return d;
  const v = value as Record<string, unknown>;
  const band = (b: RiskBand) => {
    const r = bandSchedule.safeParse(v[b]);
    return r.success ? r.data : d[b];
  };
  return { LOW: band("LOW"), MEDIUM: band("MEDIUM"), HIGH: band("HIGH") };
}

// ---------------------------------------------------------------------------------------------
// Other collection settings: what counts as an ignored reminder, payment links, cash views.

export interface CollectionsSettings {
  ignoredReminder: {
    /** Only reminders sent in the last N days count. */
    lookbackDays: number;
    /** A reminder is ignored if, after N days, the link was not opened and nothing was paid. */
    responseDays: number;
  };
  /** How long a payment link from a reminder stays valid. */
  paymentLinkValidDays: number;
  /** A buyer who cannot pay today may promise a date on the payment page. */
  promise: {
    /** Latest date they may choose, in days from today. */
    maxDaysAhead: number;
    /** How many times they may choose a date for the same invoice. */
    maxPerInvoice: number;
  };
  /** "Will I run short of cash?" */
  cashWarning: {
    /** Look this many weeks ahead. */
    weeksAhead: number;
    /** Warn when the balance would go below this amount, in rupees. */
    keepAtLeast: number;
    /** Ask the owner for a fresh bank balance after this many days. */
    askBalanceAfterDays: number;
  };
  cashView: {
    /** "Expected soon" on the overview: money expected within N days. */
    expectedWithinDays: number;
    /** DSO uses sales over the last N days. */
    dsoPeriodDays: number;
    /** Cash expected per week, for N weeks. */
    weeksAhead: number;
    /** Ageing buckets: upper ends in days late, e.g. [15, 30, 60] → 1-15, 16-30, 31-60, over 60. */
    ageingBucketDays: number[];
    /** Cash-cycle page: DSO for the last N month ends. */
    trendMonths: number;
    /** Cash-cycle page: "before" = the N days before the first reminder. */
    beforeWindowDays: number;
    /** Cash-cycle page: paid invoices needed since reminders started before comparing. */
    minComparable: number;
  };
}

export const DEFAULT_COLLECTIONS_SETTINGS: CollectionsSettings = {
  ignoredReminder: { lookbackDays: 60, responseDays: 3 },
  paymentLinkValidDays: 3,
  promise: { maxDaysAhead: 15, maxPerInvoice: 2 },
  cashWarning: { weeksAhead: 6, keepAtLeast: 0, askBalanceAfterDays: 7 },
  cashView: {
    expectedWithinDays: 30,
    dsoPeriodDays: 90,
    weeksAhead: 4,
    ageingBucketDays: [15, 30, 60],
    trendMonths: 6,
    beforeWindowDays: 90,
    minComparable: 10,
  },
};

const int = (min: number, max: number) => z.number().int().min(min).max(max);
const collectionsSchema = z.object({
  ignoredReminder: z.object({ lookbackDays: int(7, 365), responseDays: int(1, 30) }),
  paymentLinkValidDays: int(1, 30),
  promise: z.object({ maxDaysAhead: int(1, 60), maxPerInvoice: int(1, 10) }),
  cashWarning: z.object({ weeksAhead: int(1, 26), keepAtLeast: int(0, 1_000_000_000), askBalanceAfterDays: int(1, 60) }),
  cashView: z.object({
    expectedWithinDays: int(7, 180),
    dsoPeriodDays: int(30, 365),
    weeksAhead: int(1, 12),
    ageingBucketDays: z
      .array(int(1, 365))
      .min(1)
      .max(6)
      .refine((xs) => xs.every((x, i) => i === 0 || x > xs[i - 1]!), "bucket ends must increase"),
    trendMonths: int(2, 24),
    beforeWindowDays: int(30, 365),
    minComparable: int(1, 1000),
  }),
});

export function parseCollectionsSettings(value: unknown): CollectionsSettings {
  const d = DEFAULT_COLLECTIONS_SETTINGS;
  if (!value || typeof value !== "object") return d;
  const v = value as Record<string, Record<string, unknown> | number | undefined>;
  const pick = <T>(schema: z.ZodType<T>, x: unknown, fallback: T): T => {
    const r = schema.safeParse(x);
    return r.success ? r.data : fallback;
  };
  const ir = (v.ignoredReminder ?? {}) as Record<string, unknown>;
  const cv = (v.cashView ?? {}) as Record<string, unknown>;
  const pr = (v.promise ?? {}) as Record<string, unknown>;
  const cw = (v.cashWarning ?? {}) as Record<string, unknown>;
  const ws = collectionsSchema.shape.cashWarning.shape;
  const cs = collectionsSchema.shape.cashView.shape;
  return {
    ignoredReminder: {
      lookbackDays: pick(int(7, 365), ir.lookbackDays, d.ignoredReminder.lookbackDays),
      responseDays: pick(int(1, 30), ir.responseDays, d.ignoredReminder.responseDays),
    },
    paymentLinkValidDays: pick(int(1, 30), v.paymentLinkValidDays, d.paymentLinkValidDays),
    promise: {
      maxDaysAhead: pick(int(1, 60), pr.maxDaysAhead, d.promise.maxDaysAhead),
      maxPerInvoice: pick(int(1, 10), pr.maxPerInvoice, d.promise.maxPerInvoice),
    },
    cashWarning: {
      weeksAhead: pick(ws.weeksAhead, cw.weeksAhead, d.cashWarning.weeksAhead),
      keepAtLeast: pick(ws.keepAtLeast, cw.keepAtLeast, d.cashWarning.keepAtLeast),
      askBalanceAfterDays: pick(ws.askBalanceAfterDays, cw.askBalanceAfterDays, d.cashWarning.askBalanceAfterDays),
    },
    cashView: {
      expectedWithinDays: pick(cs.expectedWithinDays, cv.expectedWithinDays, d.cashView.expectedWithinDays),
      dsoPeriodDays: pick(cs.dsoPeriodDays, cv.dsoPeriodDays, d.cashView.dsoPeriodDays),
      weeksAhead: pick(cs.weeksAhead, cv.weeksAhead, d.cashView.weeksAhead),
      ageingBucketDays: pick(cs.ageingBucketDays, cv.ageingBucketDays, d.cashView.ageingBucketDays),
      trendMonths: pick(cs.trendMonths, cv.trendMonths, d.cashView.trendMonths),
      beforeWindowDays: pick(cs.beforeWindowDays, cv.beforeWindowDays, d.cashView.beforeWindowDays),
      minComparable: pick(cs.minComparable, cv.minComparable, d.cashView.minComparable),
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Credit cut-offs and what a bill gets when the file does not say (M51).

const creditSchema = z
  .object({
    goodScore: int(1, 100),
    fairScore: int(1, 100),
    lateAfterDays: int(1, 365),
    missedDates: int(1, 20),
    newBuyerLimit: int(0, 1_000_000_000),
  })
  .refine((c) => c.fairScore < c.goodScore, { message: "the half-limit score must be below the full-limit score", path: ["fairScore"] });

export interface BillingDefaults {
  /** Due date when a bill has none, in days after the bill. Null = ask every time. */
  creditDays: number | null;
  /** True: the due date counts as agreed in writing. False: it does not. Null: only what the file says. */
  writtenTerms: boolean | null;
  /** Language for buyers added without one. */
  language: "en" | "hi" | "gu" | null;
}
export const DEFAULT_BILLING: BillingDefaults = { creditDays: null, writtenTerms: null, language: null };
const billingSchema = z.object({
  creditDays: int(0, 180).nullable(),
  writtenTerms: z.boolean().nullable(),
  language: z.enum(["en", "hi", "gu"]).nullable(),
});

/** Anything unusable falls back to the default, field by field for billing and as a whole for the credit cut-offs. */
function parseCreditRules(value: unknown): CreditRules {
  const r = creditSchema.safeParse({ ...DEFAULT_CREDIT_RULES, ...(isObj(value) ? value : {}) });
  return r.success ? r.data : DEFAULT_CREDIT_RULES;
}
function parseBilling(value: unknown): BillingDefaults {
  const v = isObj(value) ? value : {};
  const field = <K extends keyof BillingDefaults>(k: K): BillingDefaults[K] => {
    const r = billingSchema.shape[k].safeParse(v[k]);
    return (r.success ? r.data : DEFAULT_BILLING[k]) as BillingDefaults[K];
  };
  return { creditDays: field("creditDays"), writtenTerms: field("writtenTerms"), language: field("language") };
}

// ---------------------------------------------------------------------------------------------
// All of a seller's settings together.

export interface SellerSettings {
  latePay: LatePayConfig;
  contact: InvoiceContactPolicy;
  schedule: ReminderSchedule;
  collections: CollectionsSettings;
  credit: CreditRules;
  billing: BillingDefaults;
}

/** Storage keys (app_settings for global values, seller_settings per seller). */
export const SETTING_KEYS = {
  latePay: "late_pay_config",
  contact: "invoice_contact_policy",
  schedule: "reminder_schedule",
  collections: "collections_settings",
  credit: "credit_rules",
  billing: "billing_defaults",
} as const;
export type SettingSection = keyof typeof SETTING_KEYS;

export const DEFAULT_SELLER_SETTINGS: SellerSettings = {
  latePay: DEFAULT_LATE_PAY_CONFIG,
  contact: DEFAULT_INVOICE_CONTACT_POLICY,
  schedule: DEFAULT_REMINDER_SCHEDULE,
  collections: DEFAULT_COLLECTIONS_SETTINGS,
  credit: DEFAULT_CREDIT_RULES,
  billing: DEFAULT_BILLING,
};

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

/** Later layers win key by key; arrays are replaced, not merged. */
export function deepMerge(...layers: unknown[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const layer of layers) {
    if (!isObj(layer)) continue;
    for (const [k, v] of Object.entries(layer)) out[k] = isObj(v) && isObj(out[k]) ? deepMerge(out[k], v) : v;
  }
  return out;
}

/** Builds effective settings from the stored layers: { section: [globalValue, sellerValue] }. */
export function resolveSellerSettings(layers: Partial<Record<SettingSection, unknown[]>>): SellerSettings {
  const merged = (s: SettingSection) => deepMerge(...(layers[s] ?? []));
  return {
    latePay: parseLatePayConfig(merged("latePay")),
    contact: parseInvoiceContactPolicy(merged("contact")),
    schedule: parseReminderSchedule(merged("schedule")),
    collections: parseCollectionsSettings(merged("collections")),
    credit: parseCreditRules(merged("credit")),
    billing: parseBilling(merged("billing")),
  };
}

// ---------------------------------------------------------------------------------------------
// What the owner may change from the dashboard, checked strictly.

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "use HH:MM, 24-hour");
const contactSchema = z
  .object({
    hours: z.object({ start: hhmm, end: hhmm }),
    workingDays: z.array(int(0, 6)).min(1, "pick at least one day").max(7),
    capsPerBuyer: z.object({ perDay: int(1, 5), perWeek: int(1, 20) }),
  })
  .refine((p) => p.hours.start < p.hours.end, { message: "reminders must start before they end", path: ["hours"] })
  .refine((p) => p.capsPerBuyer.perWeek >= p.capsPerBuyer.perDay, {
    message: "the weekly limit cannot be below the daily limit",
    path: ["capsPerBuyer"],
  });

const latePaySchema = z
  .object({
    bands: z.object({ high: int(1, 100), medium: int(1, 100) }),
    graceDays: int(0, 30),
    overdueFloor: z.object({ mediumAfterDays: int(0, 365), highAfterDays: int(1, 365) }),
  })
  .refine((c) => c.bands.medium < c.bands.high, { message: "'Watch' must start below 'Likely late'", path: ["bands"] })
  .refine((c) => c.overdueFloor.mediumAfterDays < c.overdueFloor.highAfterDays, {
    message: "'Watch' must start before 'Likely late'",
    path: ["overdueFloor"],
  });

export const sellerSettingsInput = z
  .object({
    contact: contactSchema.optional(),
    schedule: scheduleSchema.optional(),
    latePay: latePaySchema.optional(),
    collections: collectionsSchema.optional(),
    credit: creditSchema.optional(),
    billing: billingSchema.optional(),
  })
  .refine((x) => Object.values(x).some((v) => v !== undefined), "nothing to change");
export type SellerSettingsInput = z.infer<typeof sellerSettingsInput>;
