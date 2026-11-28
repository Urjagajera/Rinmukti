/**
 * Compliance Gate: every outbound contact (call, visit, SMS, WhatsApp, email) is checked here
 * BEFORE it happens. All rules are evaluated (not just the first failure) so the audit trail
 * shows the full picture, and each check names its source.
 *
 * Statutory rules follow the RBI recovery-conduct amendment directions dated 6 Aug 2026,
 * effective 1 Jan 2027 (separate directions for banks, NBFCs and AIFIs with the same content).
 * Rules marked "Lender policy" are not fixed by RBI (e.g. RBI calls excessive calling a harsh
 * practice but sets no number), so their limits are configurable.
 *
 * All times are evaluated in India Standard Time (UTC+05:30, no daylight saving).
 */

export type ContactChannel = "CALL" | "VISIT" | "SMS" | "WHATSAPP" | "EMAIL";
export type ContactTarget = "BORROWER" | "GUARANTOR" | "THIRD_PARTY";
export type VisitPlace = "CHOSEN_PLACE" | "RESIDENCE" | "WORKPLACE";
export type PauseReason = "BEREAVEMENT" | "MEDICAL_EMERGENCY" | "MARRIAGE" | "CALAMITY" | "OTHER";

export const CONTACT_CHANNELS: ContactChannel[] = ["CALL", "VISIT", "SMS", "WHATSAPP", "EMAIL"];

export type RuleId =
  | "CASE_OPEN"
  | "CONTACT_HOURS"
  | "BORROWER_PREFERRED_TIME"
  | "BORROWER_OR_GUARANTOR_ONLY"
  | "SENSITIVE_OCCASION"
  | "DISPUTE_HOLD"
  | "FREQUENCY_CAP"
  | "AGENT_AUTHORISED"
  | "AGENT_CERTIFIED"
  | "AGENCY_INTIMATION"
  | "VISIT_PLACE"
  | "STATE_RULES";

/** Source of each rule, shown next to every decision. Edit wording here only. */
export const RULE_SOURCE: Record<RuleId, string> = {
  CASE_OPEN: "Lender policy: no recovery contact on a paid or closed case",
  CONTACT_HOURS: "RBI recovery conduct directions (eff. 1 Jan 2027): contact only 08:00-19:00",
  BORROWER_PREFERRED_TIME: "RBI recovery conduct directions: honour borrower's request about contact time",
  BORROWER_OR_GUARANTOR_ONLY: "RBI recovery conduct directions: discuss dues only with borrower/guarantor",
  SENSITIVE_OCCASION: "RBI recovery conduct directions: avoid bereavement, medical emergency, marriage etc.",
  DISPUTE_HOLD: "Lender policy: hold recovery contact while a dispute is open",
  FREQUENCY_CAP: "Lender policy limit (RBI: excessive calls/messages are a harsh practice)",
  AGENT_AUTHORISED: "RBI recovery conduct directions: only authorised representatives may contact",
  AGENT_CERTIFIED: "RBI recovery conduct directions: agency agents must hold IIBF certificate",
  AGENCY_INTIMATION: "RBI recovery conduct directions: agency details to borrower at least 1 day before first visit",
  VISIT_PLACE: "RBI recovery conduct directions: meet at borrower's chosen place; home/work only after 2+ no-shows",
  STATE_RULES: "State rule pack (lender policy responding to state law)",
};

export interface CompliancePolicy {
  contactHours: { start: string; end: string }; // "HH:MM" IST, inclusive
  frequencyCaps: Record<ContactChannel, { perDay: number; perWeek: number }>;
  intimationLeadHours: number;
  /** IIBF certificate rule start, and the deadline for agents engaged before that date. */
  iibf: { effectiveFrom: string; existingAgentDeadline: string };
  noShowsBeforeHomeVisit: number;
  blockWhenDisputed: boolean;
  statePacks: Record<string, { law: string; visitsRequireManagerApproval: boolean }>;
}

export const DEFAULT_COMPLIANCE_POLICY: CompliancePolicy = {
  contactHours: { start: "08:00", end: "19:00" },
  frequencyCaps: {
    CALL: { perDay: 2, perWeek: 7 },
    VISIT: { perDay: 1, perWeek: 3 },
    SMS: { perDay: 1, perWeek: 3 },
    WHATSAPP: { perDay: 1, perWeek: 3 },
    EMAIL: { perDay: 1, perWeek: 3 },
  },
  intimationLeadHours: 24,
  iibf: { effectiveFrom: "2027-01-01", existingAgentDeadline: "2027-12-31" },
  noShowsBeforeHomeVisit: 2,
  blockWhenDisputed: true,
  statePacks: {
    Karnataka: {
      law: "Karnataka Micro Loan and Small Loan (Prevention of Coercive Actions) Act, 2025",
      visitsRequireManagerApproval: true,
    },
    "Tamil Nadu": {
      law: "Tamil Nadu Money Lending Entities (Prevention of Coercive Actions) Act, 2025",
      visitsRequireManagerApproval: true,
    },
  },
};

export interface ContactRequest {
  channel: ContactChannel;
  target: ContactTarget;
  at: Date;
  /** Set when a person (agent) makes the contact; absent for the lender's own automated nudges. */
  agentId?: number;
  place?: VisitPlace; // visits only
  managerApprovalId?: number; // for state packs that require approval
}

export interface AgentInfo {
  id: number;
  active: boolean;
  /** null = the lender's own employee; otherwise the recovery agency it works for. */
  agencyId: number | null;
  agencyActive: boolean;
  iibfValidUntil: string | null; // YYYY-MM-DD
  engagedOn: string; // YYYY-MM-DD
}

export interface ComplianceContext {
  caseStatus: string;
  borrowerState: string;
  assignedAgentId: number | null;
  agent: AgentInfo | null;
  /** Borrower's preferred window "HH:MM"-"HH:MM" IST, if they set one. */
  preferredWindow: { start: string; end: string } | null;
  /** Borrower has a chosen meeting place on record. */
  hasChosenPlace: boolean;
  consecutiveNoShowsAtChosenPlace: number;
  /** Periods in which the borrower expressly asked to be contacted, even outside normal hours. */
  borrowerAuthorisations: Array<{ from: Date; to: Date }>;
  activePauses: Array<{ reason: PauseReason; until: string }>;
  /** When the borrower was told about the current agency (null = never). */
  agencyIntimationSentAt: Date | null;
  /** Earlier ALLOWED contacts on this case, any channel. */
  recentContacts: Array<{ channel: ContactChannel; at: Date }>;
}

export interface CheckResult {
  rule: RuleId;
  passed: boolean;
  detail: string;
  source: string;
}

export interface GateDecision {
  allowed: boolean;
  checks: CheckResult[]; // every rule that applied
  blockedBy: RuleId[];
  /** For blocks caused only by timing: the earliest time the same contact may be retried. */
  nextAllowedAt: Date | null;
}

// ---------- time helpers (IST) ----------
const IST_OFFSET_MIN = 330;
const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h! * 60 + m!;
};
const istMinuteOfDay = (d: Date) => {
  const m = d.getUTCHours() * 60 + d.getUTCMinutes() + IST_OFFSET_MIN;
  return m % 1440;
};
const istSecondsPastMinute = (d: Date) => d.getUTCSeconds() + d.getUTCMilliseconds() / 1000;
export const istDate = (d: Date) => new Date(d.getTime() + IST_OFFSET_MIN * 60_000).toISOString().slice(0, 10);
const istDateTimeToUtc = (date: string, minuteOfDay: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + (minuteOfDay - IST_OFFSET_MIN) * 60_000);
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const fmt = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
export const formatIst = (d: Date) => `${istDate(d)} ${fmt(istMinuteOfDay(d))} IST`;

/** Inclusive window check at minute precision: 19:00:00 is inside an 08:00-19:00 window, 19:00:30 is not. */
function inWindow(at: Date, startMin: number, endMin: number) {
  const m = istMinuteOfDay(at);
  if (m < startMin) return false;
  if (m < endMin) return true;
  return m === endMin && istSecondsPastMinute(at) === 0;
}

// ---------- the gate ----------
export function evaluateContact(
  req: ContactRequest,
  ctx: ComplianceContext,
  policy: CompliancePolicy = DEFAULT_COMPLIANCE_POLICY,
): GateDecision {
  const checks: CheckResult[] = [];
  const check = (rule: RuleId, passed: boolean, detail: string) =>
    checks.push({ rule, passed, detail, source: RULE_SOURCE[rule] });

  const authorised = ctx.borrowerAuthorisations.some((a) => req.at >= a.from && req.at <= a.to);
  const hoursStart = toMinutes(policy.contactHours.start);
  const hoursEnd = toMinutes(policy.contactHours.end);
  const when = formatIst(req.at);

  // 1. Case must still be open.
  const open = !["paid", "closed"].includes(ctx.caseStatus);
  check("CASE_OPEN", open, open ? `Case is ${ctx.caseStatus}` : `Case is already ${ctx.caseStatus}`);

  // 2. Contact hours, unless the borrower expressly asked for this time.
  const inHours = inWindow(req.at, hoursStart, hoursEnd);
  check(
    "CONTACT_HOURS",
    inHours || authorised,
    inHours
      ? `${when} is within ${policy.contactHours.start}-${policy.contactHours.end}`
      : authorised
        ? `${when} is outside normal hours but the borrower expressly asked to be contacted then`
        : `${when} is outside ${policy.contactHours.start}-${policy.contactHours.end}`,
  );

  // 3. Borrower's preferred time.
  if (ctx.preferredWindow) {
    const ok = inWindow(req.at, toMinutes(ctx.preferredWindow.start), toMinutes(ctx.preferredWindow.end));
    check(
      "BORROWER_PREFERRED_TIME",
      ok || authorised,
      ok
        ? `Within borrower's preferred time ${ctx.preferredWindow.start}-${ctx.preferredWindow.end}`
        : `Borrower asked to be contacted only ${ctx.preferredWindow.start}-${ctx.preferredWindow.end}`,
    );
  }

  // 4. Only the borrower or guarantor.
  check(
    "BORROWER_OR_GUARANTOR_ONLY",
    req.target !== "THIRD_PARTY",
    req.target === "THIRD_PARTY"
      ? "Dues may not be discussed with relatives, referees, friends or co-workers"
      : `Contacting the ${req.target.toLowerCase()}`,
  );

  // 5. Sensitive occasions.
  const pause = ctx.activePauses[0];
  check(
    "SENSITIVE_OCCASION",
    !pause,
    pause
      ? `Contact paused until ${pause.until} (${pause.reason.toLowerCase().replace(/_/g, " ")})`
      : "No sensitive occasion recorded",
  );

  // 6. Dispute hold.
  if (policy.blockWhenDisputed) {
    const disputed = ctx.caseStatus === "disputed";
    check("DISPUTE_HOLD", !disputed, disputed ? "Borrower has an open dispute on this case" : "No open dispute");
  }

  // 7. Frequency caps per channel.
  const cap = policy.frequencyCaps[req.channel];
  const sameChannel = ctx.recentContacts.filter((c) => c.channel === req.channel && c.at <= req.at);
  const today = istDate(req.at);
  const todayCount = sameChannel.filter((c) => istDate(c.at) === today).length;
  const weekCount = sameChannel.filter((c) => req.at.getTime() - c.at.getTime() < 7 * 86_400_000).length;
  const dayOk = todayCount < cap.perDay;
  const weekOk = weekCount < cap.perWeek;
  check(
    "FREQUENCY_CAP",
    dayOk && weekOk,
    !dayOk
      ? `${todayCount} ${req.channel.toLowerCase()} contact(s) already today (limit ${cap.perDay}/day)`
      : !weekOk
        ? `${weekCount} ${req.channel.toLowerCase()} contact(s) in the last 7 days (limit ${cap.perWeek}/week)`
        : `${todayCount} today, ${weekCount} this week (limits ${cap.perDay}/day, ${cap.perWeek}/week)`,
  );

  // 8-10. Rules for contacts made by a person.
  if (req.agentId !== undefined) {
    const a = ctx.agent;
    const assigned = ctx.assignedAgentId === req.agentId;
    const authorisedAgent = !!a && a.id === req.agentId && a.active && a.agencyActive && assigned;
    check(
      "AGENT_AUTHORISED",
      authorisedAgent,
      !a || a.id !== req.agentId
        ? "Unknown agent"
        : !a.active || !a.agencyActive
          ? "Agent or agency is not active"
          : !assigned
            ? "Agent is not assigned to this case"
            : "Agent is active and assigned to this case",
    );

    if (a && a.agencyId !== null) {
      const day = istDate(req.at);
      const certValid = !!a.iibfValidUntil && a.iibfValidUntil >= day;
      const ruleInForce = day >= policy.iibf.effectiveFrom;
      const inGrace = a.engagedOn < policy.iibf.effectiveFrom && day <= policy.iibf.existingAgentDeadline;
      check(
        "AGENT_CERTIFIED",
        certValid || !ruleInForce || inGrace,
        certValid
          ? `IIBF certificate valid until ${a.iibfValidUntil}`
          : !ruleInForce
            ? `IIBF rule applies from ${policy.iibf.effectiveFrom}`
            : inGrace
              ? `No IIBF certificate yet; existing agent must obtain it by ${policy.iibf.existingAgentDeadline}`
              : "Agency agent has no valid IIBF certificate",
      );

      if (req.channel === "VISIT" || req.channel === "CALL") {
        const sent = ctx.agencyIntimationSentAt;
        const leadMs = policy.intimationLeadHours * 3_600_000;
        const ok =
          !!sent && (req.channel === "VISIT" ? req.at.getTime() - sent.getTime() >= leadMs : sent <= req.at);
        check(
          "AGENCY_INTIMATION",
          ok,
          !sent
            ? "Borrower has not been sent the recovery agency's details"
            : ok
              ? `Agency details sent ${formatIst(sent)}`
              : `Agency details sent ${formatIst(sent)}; a visit needs ${policy.intimationLeadHours}h notice`,
        );
      }
    }
  }

  // 11. Place of visit.
  if (req.channel === "VISIT") {
    const place = req.place ?? "CHOSEN_PLACE";
    if (place === "CHOSEN_PLACE") {
      check("VISIT_PLACE", true, "Meeting at the borrower's chosen place");
    } else {
      const enough = ctx.consecutiveNoShowsAtChosenPlace >= policy.noShowsBeforeHomeVisit;
      const ok = !ctx.hasChosenPlace || enough;
      check(
        "VISIT_PLACE",
        ok,
        !ctx.hasChosenPlace
          ? `No chosen place on record; ${place.toLowerCase()} visit allowed`
          : enough
            ? `${ctx.consecutiveNoShowsAtChosenPlace} successive no-shows at the chosen place`
            : `Borrower chose a meeting place; ${place.toLowerCase()} visit needs ${policy.noShowsBeforeHomeVisit} successive no-shows (has ${ctx.consecutiveNoShowsAtChosenPlace})`,
      );
    }

    // 12. State rule pack.
    const pack = policy.statePacks[ctx.borrowerState];
    if (pack?.visitsRequireManagerApproval) {
      check(
        "STATE_RULES",
        req.managerApprovalId !== undefined,
        req.managerApprovalId !== undefined
          ? `Manager approval recorded (${pack.law})`
          : `Visits in ${ctx.borrowerState} need manager approval (${pack.law})`,
      );
    }
  }

  const blockedBy = checks.filter((c) => !c.passed).map((c) => c.rule);
  return {
    allowed: blockedBy.length === 0,
    checks,
    blockedBy,
    nextAllowedAt: blockedBy.length ? nextAllowed(req, ctx, policy, blockedBy) : null,
  };
}

const TIMING_RULES: RuleId[] = ["CONTACT_HOURS", "BORROWER_PREFERRED_TIME", "FREQUENCY_CAP"];

/** Earliest retry time when every failed rule is about timing; null when something else blocks. */
function nextAllowed(
  req: ContactRequest,
  ctx: ComplianceContext,
  policy: CompliancePolicy,
  blockedBy: RuleId[],
): Date | null {
  if (!blockedBy.every((r) => TIMING_RULES.includes(r))) return null;
  let start = toMinutes(policy.contactHours.start);
  let end = toMinutes(policy.contactHours.end);
  if (ctx.preferredWindow) {
    start = Math.max(start, toMinutes(ctx.preferredWindow.start));
    end = Math.min(end, toMinutes(ctx.preferredWindow.end));
    if (start > end) return null;
  }
  // Try the start of the permitted window: later today if it hasn't started yet, else following days.
  const minute = istMinuteOfDay(req.at);
  const today = istDate(req.at);
  for (let i = 0; i < 14; i++) {
    if (i === 0 && minute >= start) continue;
    const candidate = istDateTimeToUtc(addDays(today, i), start);
    const retry = evaluateContact({ ...req, at: candidate }, ctx, policy);
    if (retry.allowed) return candidate;
    if (!retry.blockedBy.every((r) => TIMING_RULES.includes(r))) return null;
  }
  return null;
}

export function parseCompliancePolicy(value: unknown): CompliancePolicy {
  if (!value || typeof value !== "object") return DEFAULT_COMPLIANCE_POLICY;
  const v = value as Partial<CompliancePolicy>;
  const d = DEFAULT_COMPLIANCE_POLICY;
  const hhmm = (x: unknown, f: string) => (typeof x === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(x) ? x : f);
  const n = (x: unknown, f: number) => (typeof x === "number" && Number.isInteger(x) && x >= 0 ? x : f);
  const caps = {} as CompliancePolicy["frequencyCaps"];
  for (const ch of CONTACT_CHANNELS) {
    const c = (v.frequencyCaps as Partial<CompliancePolicy["frequencyCaps"]> | undefined)?.[ch];
    caps[ch] = { perDay: n(c?.perDay, d.frequencyCaps[ch].perDay), perWeek: n(c?.perWeek, d.frequencyCaps[ch].perWeek) };
  }
  return {
    contactHours: { start: hhmm(v.contactHours?.start, d.contactHours.start), end: hhmm(v.contactHours?.end, d.contactHours.end) },
    frequencyCaps: caps,
    intimationLeadHours: n(v.intimationLeadHours, d.intimationLeadHours),
    iibf: {
      effectiveFrom: typeof v.iibf?.effectiveFrom === "string" ? v.iibf.effectiveFrom : d.iibf.effectiveFrom,
      existingAgentDeadline:
        typeof v.iibf?.existingAgentDeadline === "string" ? v.iibf.existingAgentDeadline : d.iibf.existingAgentDeadline,
    },
    noShowsBeforeHomeVisit: n(v.noShowsBeforeHomeVisit, d.noShowsBeforeHomeVisit),
    blockWhenDisputed: typeof v.blockWhenDisputed === "boolean" ? v.blockWhenDisputed : d.blockWhenDisputed,
    statePacks: v.statePacks && typeof v.statePacks === "object" ? v.statePacks : d.statePacks,
  };
}
