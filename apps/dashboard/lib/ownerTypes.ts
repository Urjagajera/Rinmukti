import type { ServiceNotice } from "../../../packages/api/src/monitor";
import type { Permission, Role } from "../../../packages/core/src/roles";
import type { Key } from "./i18n";
import type { CashWindow } from "../../../packages/core/src/cashScenario";
import type { ContactAdvice } from "../../../packages/db/src/contactAdvice";
import type { WhatsAppOffer } from "../../../packages/db/src/reminders";

/** Shapes returned by /api/owner/* (see packages/db/src/owner.ts). Amounts are in rupees. */

export type Band = "HIGH" | "MEDIUM" | "LOW";

export interface Owner {
  sellerId: number;
  code: string;
  legalName: string;
  ownerName: string | null;
  city: string;
  enterpriseSize: string;
  udyamRegistered: boolean;
  isTrader: boolean;
  /** 0 for the owner who registered. */
  memberId: number;
  memberName: string | null;
  role: Role;
  may: Permission[];
  /** They have finished or skipped the tour for this role. */
  tourDone: boolean;
}

export interface DataControls {
  code: string;
  /** The owner who registered the business: only they can download or delete. */
  registered: boolean;
  stored: Record<"buyers" | "bills" | "payments" | "proofs" | "messages" | "calls" | "team", number>;
  lastBackup: string | null;
  downloadedAt: string | null;
  deletion: { requestedAt: string; executeAfter: string } | null;
  waitDays: number;
  backupsKeptDays: number;
}

export interface ReceivablesSummary {
  openInvoices: number;
  outstanding: number;
  overdue: number;
  atRisk: number;
  expectedSoon: number;
  dso: number | null;
  expectedWithinDays: number;
  dsoPeriodDays: number;
}

export interface OwnerOverview {
  /** Parts of the service that are not working now. */
  service: ServiceNotice[];
  /** A booked deletion, or records brought back from a backup and not checked yet. */
  records: { deletionOn: string | null; restoredFrom: string | null };
  asOf: string;
  hasBills: boolean;
  rulesApproved: boolean;
  summary: ReceivablesSummary;
  ageing: Array<{ bucket: string; invoices: number; amount: number }>;
  expectedByWeek: Array<{ weekStart: string; amount: number }>;
  pastStatutory: { invoices: number; amount: number };
  received: { last30Days: number; previous30Days: number | null; viaGateway30Days: number; payments30Days: number };
  reminders: { messages7Days: number; linkOpened7Days: number; paidWithin7Days: number; buyersOptedOut: number };
  openDisputes: number;
  openTasks: number;
  promises: { invoices: number; amount: number; kept30Days: number; broken30Days: number };
  lastImport: { on: string; created: number; updated: number } | null;
}

export interface Receivable {
  invoiceId: number;
  invoiceNumber: string;
  buyerCode: string;
  buyerName: string;
  buyerCity: string;
  dueDate: string;
  daysToDue: number;
  outstanding: number;
  status: string;
  score: number;
  band: Band;
  reasons: Array<{ factor: string; points: number; text: string }>;
  expectedPayDate: string | null;
  statutoryDueDate: string | null;
  s43bhApplies: boolean;
  promisedOn: string | null;
  newBuyer: boolean;
}

export interface OwnerSearch {
  buyers: Array<{ buyerCode: string; name: string; city: string | null; outstanding: number }>;
  bills: Array<{ invoiceNumber: string; buyerCode: string; buyerName: string; status: string; outstanding: number }>;
}

export interface BuyerRow {
  preferredDays?: number | null;
  buyerCode: string;
  name: string;
  city: string | null;
  phone: string | null;
  language: string;
  openInvoices: number;
  outstanding: number;
  overdue: number;
  worstBand: Band | null;
  newBuyer: boolean;
  oldestDueDate: string | null;
  whatsappOptIn: boolean;
  optedOut: boolean;
  lastMessageOn: string | null;
  paidLast90Days: number;
}

export interface OwnerTask {
  reminderId: number;
  invoiceNumber: string;
  buyerName: string;
  buyerCode: string;
  buyerPhone: string | null;
  outstanding: number;
  dueDate: string;
  statutoryDueDate: string | null;
  msmedApplies: boolean;
  createdOn: string;
  plannedFor: string;
  /** Date the buyer last promised and missed for this invoice. */
  missedPromise: string | null;
  /** Link that opens WhatsApp with the message written, or why it is not offered. */
  whatsapp: WhatsAppOffer;
  advice?: ContactAdvice;
}

/** Where recorded money came from. */
export const SOURCE_LABEL = { gateway: "Online", cash: "Cash", bank: "Bank transfer or cheque", books_import: "From your books" } as const satisfies Record<string, Key>;

export interface PaymentRow {
  invoiceId: number;
  paidOn: string;
  invoiceNumber: string;
  buyerName: string;
  amount: number;
  source: keyof typeof SOURCE_LABEL;
  receiptNo: string | null;
  receiptToken: string | null;
}

export interface ImportResult {
  batchId: number;
  totalRows: number;
  invoicesCreated: number;
  invoicesUpdated: number;
  skipped: Array<{ rowNumber: number; invoiceNumber: string; reason: string }>;
  rejected: Array<{ rowNumber: number; reason: string }>;
  scored: number;
  /** Buyer details waiting for the owner, from this file and earlier ones. */
  buyerChanges: number;
  duplicateOfBatchId: number | null;
}

export interface ImportChoice {
  sheet: string;
  mapping: Record<string, number>;
  options: { creditDays?: number | null; language?: string };
}

/** What the upload page shows before anything is saved. */
export interface ImportCheck extends ImportChoice {
  sheets: string[];
  columns: Array<{ index: number; name: string; sample: string }>;
  fields: Array<{ key: string; label: string; main: boolean }>;
  remembered: boolean;
  missing: string[];
  mayHideCredits: boolean;
  badPhones: number;
  preview: {
    ready: number;
    pendingTotal: number;
    newBills: number;
    knownBills: number;
    alreadyPaid: number;
    newBuyers: number;
    buyersWithoutPhone: string[];
    openNotInFile: { count: number; amount: number };
    rejected: Array<{ rowNumber: number; reason: string }>;
    sample: Array<{ invoiceNumber: string; buyerName: string; invoiceDate: string; dueDate: string; amount: number; pending: number }>;
  } | null;
}

export const BAND_LABEL = { HIGH: "Likely late", MEDIUM: "Watch", LOW: "On track" } as const satisfies Record<Band, Key>;
export const STATUS_LABEL: Record<string, Key> = {
  open: "Open",
  part_paid: "Part paid",
  promise_to_pay: "Promised",
  disputed: "Disputed",
  paid: "Paid",
  written_off: "Written off",
};
export const LANG_LABEL: Record<string, Key> = { en: "English", hi: "Hindi", gu: "Gujarati", mr: "Marathi" };
export const TONE_LABEL: Record<string, Key> = {
  FRIENDLY: "Friendly",
  FIRM: "Firm",
  STATUTORY: "MSMED notice",
  ESCALATE: "Escalation",
};

export interface PeriodStats {
  invoicesPaid: number;
  avgDaysToPay: number | null;
  avgDaysLate: number | null;
  paidOnTimeShare: number | null;
}

export interface CashCycle {
  dsoByMonth: Array<{ asOf: string; dso: number; outstanding: number }>;
  remindersStartedOn: string | null;
  daysSinceStart: number;
  minDays: number;
  before: PeriodStats;
  since: PeriodStats;
  stillLate: number;
  viaReminderLink: { payments: number; amount: number };
  minComparable: number;
  dsoPeriodDays: number;
  periodSales: number;
  beforeWindowDays: number;
  graceDays: number;
}

// Settings (same shapes as packages/core/src/settings.ts).
export type ScheduledTone = "FRIENDLY" | "FIRM" | "ESCALATE";
export interface ScheduleStep {
  offsetDays: number;
  tone: ScheduledTone;
}
export interface ContactPolicy {
  hours: { start: string; end: string };
  /** 0 = Sunday ... 6 = Saturday */
  workingDays: number[];
  capsPerBuyer: { perDay: number; perWeek: number };
}
export interface SellerSettings {
  credit: { goodScore: number; fairScore: number; lateAfterDays: number; missedDates: number; newBuyerLimit: number };
  billing: { creditDays: number | null; writtenTerms: boolean | null; language: string | null };
  latePay: {
    bands: { high: number; medium: number };
    graceDays: number;
    overdueFloor: { mediumAfterDays: number; highAfterDays: number };
    [k: string]: unknown;
  };
  contact: ContactPolicy;
  schedule: Record<Band, ScheduleStep[]>;
  collections: {
    ignoredReminder: { lookbackDays: number; responseDays: number };
    paymentLinkValidDays: number;
    promise: { maxDaysAhead: number; maxPerInvoice: number };
    cashWarning: { weeksAhead: number; keepAtLeast: number; askBalanceAfterDays: number };
    cashView: {
      expectedWithinDays: number;
      dsoPeriodDays: number;
      weeksAhead: number;
      ageingBucketDays: number[];
      trendMonths: number;
      beforeWindowDays: number;
      minComparable: number;
    };
  };
}
export interface SettingsResponse {
  settings: SellerSettings;
  defaults: SellerSettings;
}

export interface ReminderRun {
  messagesSent: number;
  emails: { sent: number; waiting: number; failed: number };
  setupNeeded: boolean;
  invoicesCovered: number;
  ownerTasks: number;
  waiting: number;
  waitingForPhone: number;
  nextAllowedAt: string | null;
  blocked: number;
}

export interface CashCase {
  shortOn: string | null;
  lowest: number;
  lowestOn: string;
  gap: number;
}

export interface CashForecast {
  today: string;
  until: string;
  startBalance: number;
  keepAtLeast: number;
  days: Array<{ date: string; expected: number; careful: number }>;
  weeks: Array<{ from: string; to: string; comingIn: number; comingInCareful: number; goingOut: number; endExpected: number; endCareful: number }>;
  expected: CashCase;
  careful: CashCase;
  level: "short" | "at_risk" | "ok";
  notCounted: { bills: number; amount: number };
  call: { by: string; buyers: Array<{ buyerCode: string; buyerName: string; amount: number; bills: number }>; total: number; enough: boolean } | null;
  shortfall: import("../../../packages/core/src/cashForecast").Shortfall | null;
}


export interface CashView {
  comparison?: CashWindow & { received30: number };
  balance: { amount: number; asOf: string; age: number; askAgain: boolean } | null;
  outgoings: Array<{ id: number; name: string; amount: number; repeats: "once" | "weekly" | "monthly"; nextDue: string }>;
  forecast: CashForecast | null;
}

/** As sent: dates are text. */
type Sent<T> = T extends Date ? string : T extends (infer U)[] ? Sent<U>[] : T extends object ? { [K in keyof T]: Sent<T[K]> } : T;
export interface BooksPage { books: Sent<import("../../../packages/db/src/books").BooksView> | null; zoho: boolean; practice: boolean }
export type UsagePage = Sent<import("../../../packages/db/src/plans").Usage>;
