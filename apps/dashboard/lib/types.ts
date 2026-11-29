export type ManagerRole = "L2_MANAGER" | "L1_MANAGER" | "EXECUTIVE";

export interface Manager {
  id: number;
  employeeCode: string;
  fullName: string;
  role: ManagerRole;
  branchCode: string | null;
}

export interface Overview {
  scope: { branch: string | null; asOf: string };
  cases: { open: number; inProgress: number; paid: number; field: number; digital: number };
  money: { overdueOpen: number; collected30d: number; collectedAll: number; collectionRate: number | null };
  ageing: Array<{ bucket: string; cases: number; overdue: number }>;
  risk: Array<{ band: string; cases: number }>;
  field: { visits7d: number; lowConfidence7d: number; awaitingReview: number; activeAgents7d: number };
  compliance: { attempts7d: number; blocked7d: number; topBlocks: Array<{ rule: string; count: number }> };
  cost: { spend30d: number; recoveries30d: number; perRecovery: number | null; assumptions: Record<string, unknown> };
  audit: { entries: number; chainOk: boolean };
  promises: { open: number; kept30d: number; broken30d: number; keptRate: number | null; openEscalations: number };
}

export interface AgentRow {
  agentId: number;
  name: string;
  employeeCode: string;
  branch: string | null;
  agency: string | null;
  openCases: number;
  visits7d: number;
  lowConfidence7d: number;
  blocked7d: number;
  collected30d: number;
  rank: number | null;
}

export interface FieldVisit {
  visitId: number;
  caseId: number;
  at: string;
  lat: number;
  lng: number;
  confidence: "HIGH" | "MEDIUM" | "LOW";
  distanceMeters: number | null;
  flags: string[];
  agentName: string;
  borrowerName: string;
  city: string;
  needsReview: boolean;
  review: { decision: string; note: string; by: string; at: string } | null;
  capturedOffline: boolean;
  gateBlockedBy: string[];
}

export interface QueueItem {
  caseId: number;
  accountNumber: string;
  borrowerName: string;
  phoneMasked: string;
  city: string;
  branch: string;
  dpd: number;
  smaBucket: string;
  overdueAmount: number;
  riskScore: number;
  riskBand: string;
  priority: number;
  channel: string;
  status: string;
  assignedAgent: { id: number; name: string } | null;
  reasons: string[];
}

export interface AuditEntry {
  seq: number;
  at: string;
  actor: string;
  action: string;
  entityType: string;
  entityId: string;
  payload: unknown;
  prevHash: string;
  hash: string;
}

export const ROLE_LABEL: Record<ManagerRole, string> = {
  L2_MANAGER: "Level-2 manager",
  L1_MANAGER: "Level-1 manager",
  EXECUTIVE: "Executive",
};

export const SMA_LABEL: Record<string, string> = { SMA_0: "SMA-0", SMA_1: "SMA-1", SMA_2: "SMA-2", NPA: "NPA" };

export const RULE_LABEL: Record<string, string> = {
  CASE_OPEN: "Case already paid",
  CONTACT_HOURS: "Outside 08:00-19:00",
  BORROWER_PREFERRED_TIME: "Borrower's preferred time",
  BORROWER_OR_GUARANTOR_ONLY: "Third-party contact",
  SENSITIVE_OCCASION: "Sensitive occasion pause",
  DISPUTE_HOLD: "Open dispute",
  FREQUENCY_CAP: "Contact limit reached",
  AGENT_AUTHORISED: "Agent not assigned",
  AGENT_CERTIFIED: "No IIBF certificate",
  AGENCY_INTIMATION: "Agency details not sent",
  VISIT_PLACE: "Not borrower's chosen place",
  STATE_RULES: "State rule pack",
};
