/**
 * M51: turns an owner's setup answers into proposed rules, each with the reason for it.
 *
 * Every question may be skipped, and a skipped question changes nothing. The suggestions are starting points we
 * chose, not figures from any industry data. The owner sees them and approves them before a reminder can go out.
 */
import { z } from "zod";
import type { ReminderSchedule, SellerSettings } from "./settings";

export const INDUSTRIES = {
  TEXTILES: { label: "Textiles and garments", creditDays: 45 },
  MANUFACTURING: { label: "Other manufacturing", creditDays: 45 },
  PARTS: { label: "Machinery, parts and hardware", creditDays: 30 },
  WHOLESALE: { label: "Wholesale and distribution", creditDays: 30 },
  FOOD: { label: "Food and farm produce", creditDays: 15 },
  CONSTRUCTION: { label: "Construction and contracting", creditDays: 45 },
  TRANSPORT: { label: "Transport and logistics", creditDays: 30 },
  IT: { label: "IT and software services", creditDays: 30 },
  PROFESSIONAL: { label: "Professional and other services", creditDays: 15 },
  OTHER: { label: "Something else", creditDays: 30 },
} as const;
export type Industry = keyof typeof INDUSTRIES;

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const setupAnswersSchema = z.object({
  /** Only suggests the credit days below. */
  industry: z.enum(Object.keys(INDUSTRIES) as [Industry, ...Industry[]]).optional(),
  /** What the business mainly does. A trader buys and resells goods. */
  activity: z.enum(["MAKE", "TRADE", "SERVICE"]).optional(),
  size: z.enum(["MICRO", "SMALL", "MEDIUM"]).optional(),
  udyamNumber: z.string().trim().toUpperCase().regex(/^UDYAM-[A-Z]{2}-\d{2}-\d{7}$/).optional(),
  creditDays: z.number().int().min(0).max(180).optional(),
  /** Whether buyers agree to the payment date in writing, such as on the order or invoice. */
  writtenTerms: z.boolean().optional(),
  /** Rupees. */
  typicalBill: z.number().int().min(1).max(1_000_000_000).optional(),
  hours: z.object({ start: hhmm, end: hhmm }).refine((h) => h.start < h.end).optional(),
  workingDays: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional(),
  language: z.enum(["en", "hi", "gu"]).optional(),
  books: z.enum(["TALLY", "ZOHO", "EXCEL", "PAPER"]).optional(),
  /** Who calls buyers about late bills. TEAM suggests inviting someone as Collections. */
  followUp: z.enum(["ME", "TEAM"]).optional(),
}).strict();
export type SetupAnswers = z.infer<typeof setupAnswersSchema>;

/** Buyers on short credit are reminded closer to the date and followed up sooner; on long credit, earlier and wider. */
export function scheduleFor(creditDays: number, usual: ReminderSchedule): ReminderSchedule {
  if (creditDays <= 15) return {
    LOW: [{ offsetDays: -1, tone: "FRIENDLY" }, { offsetDays: 3, tone: "FIRM" }, { offsetDays: 10, tone: "ESCALATE" }],
    MEDIUM: [{ offsetDays: -2, tone: "FRIENDLY" }, { offsetDays: 0, tone: "FRIENDLY" }, { offsetDays: 3, tone: "FIRM" }, { offsetDays: 7, tone: "FIRM" }, { offsetDays: 14, tone: "ESCALATE" }],
    HIGH: [{ offsetDays: -3, tone: "FRIENDLY" }, { offsetDays: 0, tone: "FIRM" }, { offsetDays: 2, tone: "FIRM" }, { offsetDays: 5, tone: "FIRM" }, { offsetDays: 10, tone: "ESCALATE" }],
  };
  if (creditDays < 45) return usual;
  return {
    LOW: [{ offsetDays: -5, tone: "FRIENDLY" }, { offsetDays: 0, tone: "FRIENDLY" }, { offsetDays: 5, tone: "FIRM" }, { offsetDays: 15, tone: "ESCALATE" }],
    MEDIUM: [{ offsetDays: -7, tone: "FRIENDLY" }, { offsetDays: 0, tone: "FRIENDLY" }, { offsetDays: 3, tone: "FIRM" }, { offsetDays: 10, tone: "FIRM" }, { offsetDays: 20, tone: "ESCALATE" }],
    HIGH: [{ offsetDays: -10, tone: "FRIENDLY" }, { offsetDays: -3, tone: "FRIENDLY" }, { offsetDays: 0, tone: "FIRM" }, { offsetDays: 3, tone: "FIRM" }, { offsetDays: 7, tone: "FIRM" }, { offsetDays: 14, tone: "ESCALATE" }],
  };
}

export interface LegalStanding {
  /** MSMED Act payment protection: Udyam-registered micro and small suppliers. */
  msmed: boolean;
  /** The buyer's tax deduction rule. We never claim it for traders, where its use is debated. */
  tax: boolean;
}
export const legalStanding = (b: { udyam: boolean; size: string; isTrader: boolean }): LegalStanding => {
  const msmed = b.udyam && b.size !== "MEDIUM";
  return { msmed, tax: msmed && !b.isTrader };
};

export interface ProposedRule { title: string; value: string; why: string }
type Editable = Pick<SellerSettings, "contact" | "schedule" | "credit" | "billing">;

/** What would be saved, and how it reads. Sections no answer touches are left out, so they stay as they are. */
export function proposeRules(a: SetupAnswers, now: SellerSettings, usual: ReminderSchedule, business: { udyam: boolean; size: string; isTrader: boolean }) {
  const settings: Partial<Editable> = {};
  const rules: ProposedRule[] = [];
  const next = {
    udyam: business.udyam || a.udyamNumber !== undefined,
    size: a.size ?? business.size,
    isTrader: a.activity === undefined ? business.isTrader : a.activity === "TRADE",
  };
  const billing = { ...now.billing };

  if (a.creditDays !== undefined) {
    billing.creditDays = a.creditDays;
    settings.schedule = scheduleFor(a.creditDays, usual);
    const watch = settings.schedule.MEDIUM;
    rules.push(
      { title: "Due date", value: a.creditDays === 0 ? "The day of the bill" : `${a.creditDays} days after the bill`, why: "Used when a bill has no due date of its own." },
      { title: "First reminder", value: `${-watch[0]!.offsetDays} ${watch[0]!.offsetDays === -1 ? "day" : "days"} before the due date`,
        why: a.creditDays <= 15 ? "Short credit, so reminders stay close to the date and calls come sooner."
          : a.creditDays >= 45 ? "Long credit, so buyers hear from you earlier." : "The usual timing. Buyers who pay late hear from you earlier." },
    );
  }
  if (a.writtenTerms !== undefined) billing.writtenTerms = a.writtenTerms;
  if (a.language !== undefined) {
    billing.language = a.language;
    rules.push({ title: "Language for new buyers", value: { en: "English", hi: "Hindi", gu: "Gujarati" }[a.language], why: "You can change it for each buyer in your file." });
  }
  if (a.creditDays !== undefined || a.writtenTerms !== undefined || a.language !== undefined) settings.billing = billing;

  if (a.hours || a.workingDays) {
    settings.contact = { ...now.contact, ...(a.hours ? { hours: a.hours } : {}), ...(a.workingDays ? { workingDays: [...new Set(a.workingDays)].sort((x, y) => x - y) } : {}) };
    const c = settings.contact;
    rules.push({ title: "When buyers may be contacted", value: `${c.hours.start} to ${c.hours.end}, ${c.workingDays.length} days a week`, why: `At most ${c.capsPerBuyer.perDay} a day and ${c.capsPerBuyer.perWeek} a week for each buyer.` });
  }
  if (a.typicalBill !== undefined) {
    settings.credit = { ...now.credit, newBuyerLimit: a.typicalBill };
    rules.push({ title: "Credit for a new buyer", value: `₹${a.typicalBill.toLocaleString("en-IN")}`, why: "One typical bill, until the buyer has paid three. It is a suggestion and blocks nothing." });
  }

  if (a.followUp === "TEAM") rules.push({ title: "Your team", value: "Invite someone as Collections next", why: "They get calls and reminders, and do not see your cash or credit limits. Nobody is invited for you." });

  const legal = legalStanding(next);
  rules.push(!legal.msmed
    ? { title: "Legal notices", value: "Not used",
        why: next.size === "MEDIUM" ? "The MSMED Act payment rules do not cover medium enterprises." : "They need a Udyam registration. Reminders stay polite requests." }
    : { title: "Legal notices", value: billing.writtenTerms === false ? "After 15 days" : billing.writtenTerms ? "After the agreed date, at most 45 days" : "After 15 days, or the agreed date if your file has one",
        why: `The MSMED Act limit for registered micro and small suppliers.${legal.tax ? " Buyers are also told about their tax deduction." : " The tax deduction rule is left out, because its use for traders is debated."}` });
  return { settings, rules, business: next, legal };
}
