import type { ComplianceContext, CompliancePolicy, ContactChannel, RuleId } from "@rinmukti/core";

export interface Agent {
  id: number;
  employeeCode: string;
  fullName: string;
  agencyName: string | null;
  branchCode: string | null;
}

/** Compliance context as it arrives over JSON (dates are strings). */
export type ComplianceContextJson = Omit<
  ComplianceContext,
  "borrowerAuthorisations" | "agencyIntimationSentAt" | "recentContacts"
> & {
  borrowerAuthorisations: Array<{ from: string; to: string }>;
  agencyIntimationSentAt: string | null;
  recentContacts: Array<{ channel: ContactChannel; at: string }>;
};

export interface WorkItem {
  caseId: number;
  accountNumber: string;
  borrowerName: string;
  phoneMasked: string;
  address: string;
  city: string;
  pincode: string;
  location: { lat: number; lng: number } | null;
  language: string;
  product: string;
  dpd: number;
  smaBucket: string;
  overdueAmount: number;
  emiAmount: number;
  riskScore: number;
  riskBand: string;
  priority: number;
  reasons: Array<{ text: string; points: number }>;
  status: string;
  lastVisitAt: string | null;
  openPromise: { amountPaise: number; promisedDate: string } | null;
  brokenPromises90d: number;
  compliance: ComplianceContextJson;
}

export interface Worklist {
  agent: Agent;
  generatedAt: string;
  policy: CompliancePolicy;
  items: WorkItem[];
}

export interface Decision {
  allowed: boolean;
  blockedBy: RuleId[];
  checks: Array<{ rule: RuleId; passed: boolean; detail: string; source: string }>;
  nextAllowedAt: string | null;
}

export interface CheckInResult {
  decision: Decision;
  visitId: number | null;
  confidence: "HIGH" | "MEDIUM" | "LOW" | null;
  distanceMeters: number | null;
  flags: Array<{ code: string; severity: string; detail: string }>;
  needsReview: boolean;
  replayed: boolean;
}

export interface HistoryEntry {
  at: string;
  kind: "contact" | "visit" | "note" | "payment" | "promise" | "dispute";
  title: string;
  detail: string;
}

export function reviveCompliance(c: ComplianceContextJson): ComplianceContext {
  return {
    ...c,
    borrowerAuthorisations: c.borrowerAuthorisations.map((a) => ({ from: new Date(a.from), to: new Date(a.to) })),
    agencyIntimationSentAt: c.agencyIntimationSentAt ? new Date(c.agencyIntimationSentAt) : null,
    recentContacts: c.recentContacts.map((r) => ({ channel: r.channel, at: new Date(r.at) })),
  };
}
