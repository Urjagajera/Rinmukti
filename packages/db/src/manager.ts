import { maskPhone } from "@rinmukti/core";
import { appendAudit, readAuditLog, verifyAuditLog } from "./audit";
import type { Db } from "./client";
import { ForbiddenError, hashPin, NotFoundError, RuleError, verifyPin } from "./field";
import { listOpenEscalations, resolveEscalationTx, type EscalationView } from "./promises";

/**
 * Role-restricted views (PS "Simple Permissions"):
 * - Level-2 manager: everything for their own branch, borrower names but phones masked.
 * - Level-1 manager: everything across branches.
 * - Executive: aggregates only (overview, agent board) - no borrower-level data.
 */
export type ManagerRole = "L2_MANAGER" | "L1_MANAGER" | "EXECUTIVE";

export interface ManagerProfile {
  id: number;
  employeeCode: string;
  fullName: string;
  role: ManagerRole;
  branchCode: string | null;
}

export async function managerLogin(db: Db, employeeCode: string, pin: string): Promise<ManagerProfile | null> {
  const r = await db.query<Record<string, unknown>>(
    `select m.id, m.employee_code, m.full_name, m.role::text as role, m.pin_hash, m.active, b.code as branch_code
       from managers m left join branches b on b.id = m.branch_id where m.employee_code = $1`,
    [employeeCode.trim().toUpperCase()],
  );
  const m = r.rows[0];
  const ok = verifyPin(pin, (m?.pin_hash as string | undefined) ?? hashPin("not-a-real-pin"));
  if (!m || !ok || !m.active) return null;
  return toProfile(m);
}

export async function getManager(db: Db, id: number): Promise<ManagerProfile | null> {
  const r = await db.query<Record<string, unknown>>(
    `select m.id, m.employee_code, m.full_name, m.role::text as role, m.active, b.code as branch_code
       from managers m left join branches b on b.id = m.branch_id where m.id = $1`,
    [id],
  );
  const m = r.rows[0];
  return m && m.active ? toProfile(m) : null;
}

const toProfile = (m: Record<string, unknown>): ManagerProfile => ({
  id: Number(m.id),
  employeeCode: String(m.employee_code),
  fullName: String(m.full_name),
  role: m.role as ManagerRole,
  branchCode: m.branch_code === null || m.branch_code === undefined ? null : String(m.branch_code),
});

/** The branch a request may see: an L2 manager is pinned to their branch; others may filter or see all. */
export function branchScope(m: ManagerProfile, requested?: string | null): string | null {
  if (m.role === "L2_MANAGER") {
    if (requested && requested !== m.branchCode) throw new ForbiddenError("outside your branch");
    return m.branchCode;
  }
  return requested || null;
}

export function requireCaseLevelAccess(m: ManagerProfile) {
  if (m.role === "EXECUTIVE") throw new ForbiddenError("executives see aggregates only");
}

// ---------- overview ----------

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

const BRANCH_JOIN = `join loan_accounts la on la.id = c.loan_account_id join branches br on br.id = la.branch_id`;
const BRANCH_WHERE = `($1::text is null or br.code = $1)`;
const n = (v: unknown) => Number(v ?? 0);

export async function getOverview(db: Db, m: ManagerProfile, requestedBranch: string | null, now = new Date()): Promise<Overview> {
  const branch = branchScope(m, requestedBranch);
  const since30 = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const since7 = new Date(now.getTime() - 7 * 86_400_000).toISOString();

  const cases = (await db.query<Record<string, unknown>>(
    `select count(*) filter (where c.status not in ('paid','closed'))::int as open,
            count(*) filter (where c.status = 'in_progress')::int as in_progress,
            count(*) filter (where c.status = 'paid')::int as paid,
            count(*) filter (where c.status not in ('paid','closed') and c.channel = 'FIELD')::int as field,
            count(*) filter (where c.status not in ('paid','closed') and c.channel = 'DIGITAL')::int as digital,
            coalesce(sum(la.overdue_amount) filter (where c.status not in ('paid','closed')), 0)::text as overdue_open
       from cases c ${BRANCH_JOIN} where ${BRANCH_WHERE}`,
    [branch],
  )).rows[0]!;

  const pay = (await db.query<Record<string, unknown>>(
    `select coalesce(sum(p.amount_paise), 0)::text as all_paise,
            coalesce(sum(p.amount_paise) filter (where p.paid_at >= $2), 0)::text as recent_paise,
            count(distinct p.case_id) filter (where p.paid_at >= $2 and c.status = 'paid')::int as recoveries
       from payments p join cases c on c.id = p.case_id ${BRANCH_JOIN} where ${BRANCH_WHERE}`,
    [branch, since30],
  )).rows[0]!;
  const collectedAll = n(pay.all_paise) / 100;
  const overdueOpen = n(cases.overdue_open);

  const ageing = await db.query<Record<string, unknown>>(
    `select c.sma_bucket::text as bucket, count(*)::int as cases, coalesce(sum(la.overdue_amount), 0)::text as overdue
       from cases c ${BRANCH_JOIN} where ${BRANCH_WHERE} and c.status not in ('paid','closed') group by 1`,
    [branch],
  );
  const risk = await db.query<Record<string, unknown>>(
    `select c.risk_band::text as band, count(*)::int as cases
       from cases c ${BRANCH_JOIN} where ${BRANCH_WHERE} and c.status not in ('paid','closed') group by 1`,
    [branch],
  );
  const visits = (await db.query<Record<string, unknown>>(
    `select count(*) filter (where v.checked_in_at >= $2)::int as visits7d,
            count(*) filter (where v.checked_in_at >= $2 and v.confidence = 'LOW')::int as low7d,
            count(*) filter (where v.needs_review and r.visit_id is null)::int as awaiting,
            count(distinct v.agent_id) filter (where v.checked_in_at >= $2)::int as agents
       from visits v left join visit_reviews r on r.visit_id = v.id join cases c on c.id = v.case_id ${BRANCH_JOIN}
      where ${BRANCH_WHERE}`,
    [branch, since7],
  )).rows[0]!;
  const attempts = (await db.query<Record<string, unknown>>(
    `select count(*)::int as total, count(*) filter (where not a.allowed)::int as blocked
       from contact_attempts a join cases c on c.id = a.case_id ${BRANCH_JOIN}
      where ${BRANCH_WHERE} and a.requested_at >= $2`,
    [branch, since7],
  )).rows[0]!;
  const topBlocks = await db.query<{ rule: string; count: number }>(
    `select rule, count(*)::int as count
       from contact_attempts a join cases c on c.id = a.case_id ${BRANCH_JOIN}, unnest(a.blocked_by) as rule
      where ${BRANCH_WHERE} and a.requested_at >= $2 group by rule order by count desc limit 5`,
    [branch, since7],
  );

  // Cost per recovery = estimated contact spend in 30 days / cases paid in 30 days.
  const costModel = ((await db.query<{ value: Record<string, unknown> }>("select value from app_settings where key = 'cost_model'")).rows[0]
    ?.value ?? {}) as Record<string, unknown>;
  const unit = (k: string) => (typeof costModel[k] === "number" ? (costModel[k] as number) : 0);
  const spendRows = await db.query<{ channel: string; n: number }>(
    `select a.channel::text as channel, count(*)::int as n
       from contact_attempts a join cases c on c.id = a.case_id ${BRANCH_JOIN}
      where ${BRANCH_WHERE} and a.allowed and a.requested_at >= $2 group by 1`,
    [branch, since30],
  );
  const spend30d = spendRows.rows.reduce((s, r) => s + r.n * unit(r.channel.toLowerCase()), 0);
  const recoveries = n(pay.recoveries);

  const prom = (await db.query<Record<string, unknown>>(
    `select count(*) filter (where p.status = 'OPEN')::int as open,
            count(*) filter (where p.status = 'KEPT' and p.resolved_at >= $2)::int as kept,
            count(*) filter (where p.status in ('BROKEN','PARTLY_KEPT') and p.resolved_at >= $2)::int as broken
       from promises p join cases c on c.id = p.case_id ${BRANCH_JOIN} where ${BRANCH_WHERE}`,
    [branch, since30],
  )).rows[0]!;
  const esc = (await db.query<{ n: number }>(
    `select count(*)::int as n from escalations e join cases c on c.id = e.case_id ${BRANCH_JOIN}
      where ${BRANCH_WHERE} and e.status = 'OPEN'`,
    [branch],
  )).rows[0]!;

  const chain = await verifyAuditLog(db);
  const order = ["SMA_0", "SMA_1", "SMA_2", "NPA"];
  return {
    scope: { branch, asOf: now.toISOString() },
    cases: { open: n(cases.open), inProgress: n(cases.in_progress), paid: n(cases.paid), field: n(cases.field), digital: n(cases.digital) },
    money: {
      overdueOpen,
      collected30d: n(pay.recent_paise) / 100,
      collectedAll,
      collectionRate: collectedAll + overdueOpen > 0 ? collectedAll / (collectedAll + overdueOpen) : null,
    },
    ageing: order.map((b) => {
      const r = ageing.rows.find((x) => x.bucket === b);
      return { bucket: b, cases: n(r?.cases), overdue: n(r?.overdue) };
    }),
    risk: ["HIGH", "MEDIUM", "LOW"].map((b) => ({ band: b, cases: n(risk.rows.find((x) => x.band === b)?.cases) })),
    field: { visits7d: n(visits.visits7d), lowConfidence7d: n(visits.low7d), awaitingReview: n(visits.awaiting), activeAgents7d: n(visits.agents) },
    compliance: { attempts7d: n(attempts.total), blocked7d: n(attempts.blocked), topBlocks: topBlocks.rows },
    cost: { spend30d, recoveries30d: recoveries, perRecovery: recoveries > 0 ? spend30d / recoveries : null, assumptions: costModel },
    audit: { entries: chain.entries, chainOk: chain.ok },
    promises: {
      open: n(prom.open),
      kept30d: n(prom.kept),
      broken30d: n(prom.broken),
      keptRate: n(prom.kept) + n(prom.broken) > 0 ? n(prom.kept) / (n(prom.kept) + n(prom.broken)) : null,
      openEscalations: n(esc.n),
    },
  };
}

// ---------- agent board: rankings only from gateway-confirmed money ----------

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
  /** Dense rank by confirmed collections; agents with equal amounts share a rank. null = nothing confirmed yet. */
  rank: number | null;
}

export async function getAgentBoard(db: Db, m: ManagerProfile, requestedBranch: string | null, now = new Date()): Promise<AgentRow[]> {
  const branch = branchScope(m, requestedBranch);
  const since30 = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const since7 = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const rows = await db.query<Record<string, unknown>>(
    `select ag.id, ag.full_name, ag.employee_code, br.code as branch, ra.name as agency,
            (select count(*) from cases c where c.assigned_agent_id = ag.id and c.status not in ('paid','closed'))::int as open_cases,
            (select count(*) from visits v where v.agent_id = ag.id and v.checked_in_at >= $3)::int as visits7d,
            (select count(*) from visits v where v.agent_id = ag.id and v.checked_in_at >= $3 and v.confidence = 'LOW')::int as low7d,
            (select count(*) from contact_attempts a where a.agent_id = ag.id and a.requested_at >= $3 and not a.allowed)::int as blocked7d,
            (select coalesce(sum(p.amount_paise), 0) from payments p join payment_links pl on pl.id = p.payment_link_id
              where pl.created_by = 'agent:' || ag.id and p.paid_at >= $2)::text as collected_paise
       from agents ag left join branches br on br.id = ag.branch_id left join recovery_agencies ra on ra.id = ag.agency_id
      where ag.active and ($1::text is null or br.code = $1)`,
    [branch, since30, since7],
  );
  const list = rows.rows.map((r) => ({
    agentId: Number(r.id),
    name: String(r.full_name),
    employeeCode: String(r.employee_code),
    branch: r.branch === null ? null : String(r.branch),
    agency: r.agency === null ? null : String(r.agency),
    openCases: n(r.open_cases),
    visits7d: n(r.visits7d),
    lowConfidence7d: n(r.low7d),
    blocked7d: n(r.blocked7d),
    collected30d: n(r.collected_paise) / 100,
    rank: null as number | null,
  }));
  list.sort((a, b) => b.collected30d - a.collected30d || a.name.localeCompare(b.name));
  let rank = 0;
  let last: number | null = null;
  for (const a of list) {
    if (a.collected30d <= 0) continue;
    if (a.collected30d !== last) {
      rank++;
      last = a.collected30d;
    }
    a.rank = rank;
  }
  return list;
}

// ---------- case-level views (not for executives) ----------

export interface FieldVisit {
  visitId: number;
  caseId: number;
  at: string;
  lat: number;
  lng: number;
  confidence: string;
  distanceMeters: number | null;
  flags: string[];
  agentName: string;
  borrowerName: string;
  city: string;
  needsReview: boolean;
  review: { decision: string; note: string; by: string; at: string } | null;
  capturedOffline: boolean;
  /** Rules the server-side gate check failed for this visit (offline visits it disagreed with). */
  gateBlockedBy: string[];
}

const iso = (v: unknown) => (v instanceof Date ? v : new Date(String(v))).toISOString();
const json = <T>(v: unknown): T => (typeof v === "string" ? JSON.parse(v) : v) as T;

export async function getFieldVisits(
  db: Db,
  m: ManagerProfile,
  opts: { branch?: string | null; since?: Date; onlyAwaitingReview?: boolean } = {},
): Promise<FieldVisit[]> {
  requireCaseLevelAccess(m);
  const branch = branchScope(m, opts.branch ?? null);
  const rows = await db.query<Record<string, unknown>>(
    `select v.id, v.case_id, v.checked_in_at, v.latitude, v.longitude, v.confidence::text as confidence, v.distance_m,
            v.integrity_flags, v.needs_review, v.captured_offline, ag.full_name as agent, b.full_name as borrower, b.city,
            r.decision, r.note, r.reviewed_at, mg.full_name as reviewer, ca.blocked_by
       from visits v join agents ag on ag.id = v.agent_id join cases c on c.id = v.case_id ${BRANCH_JOIN}
       join borrowers b on b.id = la.borrower_id
       left join visit_reviews r on r.visit_id = v.id left join managers mg on mg.id = r.reviewed_by
       left join contact_attempts ca on ca.id = v.contact_attempt_id
      where ${BRANCH_WHERE} and ($2::timestamptz is null or v.checked_in_at >= $2)
        and (not $3 or (v.needs_review and r.visit_id is null))
      order by v.checked_in_at desc limit 300`,
    [branch, opts.since?.toISOString() ?? null, opts.onlyAwaitingReview ?? false],
  );
  return rows.rows.map((r) => ({
    visitId: Number(r.id),
    caseId: Number(r.case_id),
    at: iso(r.checked_in_at),
    lat: Number(r.latitude),
    lng: Number(r.longitude),
    confidence: String(r.confidence),
    distanceMeters: r.distance_m === null ? null : Number(r.distance_m),
    flags: json<Array<{ detail: string }>>(r.integrity_flags).map((f) => f.detail),
    agentName: String(r.agent),
    borrowerName: String(r.borrower),
    city: String(r.city),
    needsReview: Boolean(r.needs_review),
    review: r.decision ? { decision: String(r.decision), note: String(r.note), by: String(r.reviewer), at: iso(r.reviewed_at) } : null,
    capturedOffline: Boolean(r.captured_offline),
    gateBlockedBy: Array.isArray(r.blocked_by) ? (r.blocked_by as string[]) : [],
  }));
}

export async function reviewVisit(
  db: Db,
  m: ManagerProfile,
  visitId: number,
  decision: "ACCEPTED" | "REJECTED",
  note: string,
) {
  requireCaseLevelAccess(m);
  if (note.trim().length < 3) throw new RuleError("a review needs a short note");
  return db.transaction(async (tx) => {
    const v = await tx.query<{ case_id: number; branch: string; needs_review: boolean }>(
      `select v.case_id, br.code as branch, v.needs_review from visits v join cases c on c.id = v.case_id ${BRANCH_JOIN}
        where v.id = $1`,
      [visitId],
    );
    const row = v.rows[0];
    if (!row) throw new NotFoundError("visit not found");
    branchScope(m, row.branch);
    if (!row.needs_review) throw new RuleError("this visit does not need review");
    const ins = await tx.query(
      `insert into visit_reviews (visit_id, decision, note, reviewed_by) values ($1, $2, $3, $4)
       on conflict (visit_id) do nothing returning visit_id`,
      [visitId, decision, note.trim(), m.id],
    );
    if (!ins.rows[0]) throw new RuleError("this visit was already reviewed");
    await appendAudit(tx, {
      actor: `manager:${m.id}`,
      action: "visit.reviewed",
      entityType: "case",
      entityId: Number(row.case_id),
      payload: { visitId, decision, note: note.trim() },
    });
  });
}

/** PS: reassignment and workload balancing. The new agent must be active and in the case's branch. */
export async function reassignCase(db: Db, m: ManagerProfile, caseId: number, agentId: number, reason: string) {
  requireCaseLevelAccess(m);
  return db.transaction(async (tx) => {
    const c = await tx.query<{ branch: string; from_agent: number | null; status: string }>(
      `select br.code as branch, c.assigned_agent_id as from_agent, c.status::text as status
         from cases c ${BRANCH_JOIN} where c.id = $1 for update of c`,
      [caseId],
    );
    const row = c.rows[0];
    if (!row) throw new NotFoundError("case not found");
    branchScope(m, row.branch);
    if (row.status === "paid" || row.status === "closed") throw new RuleError(`case is ${row.status}`);
    const a = await tx.query<{ branch: string | null; active: boolean }>(
      "select br.code as branch, ag.active from agents ag left join branches br on br.id = ag.branch_id where ag.id = $1",
      [agentId],
    );
    const ag = a.rows[0];
    if (!ag || !ag.active) throw new NotFoundError("agent not found or inactive");
    if (ag.branch !== row.branch) throw new ForbiddenError("agent works in a different branch");
    await tx.query("update cases set assigned_agent_id = $2, updated_at = now(), version = version + 1 where id = $1", [caseId, agentId]);
    await appendAudit(tx, {
      actor: `manager:${m.id}`,
      action: "case.reassigned",
      entityType: "case",
      entityId: caseId,
      payload: { fromAgentId: row.from_agent === null ? null : Number(row.from_agent), toAgentId: agentId, reason },
    });
  });
}

export interface ManagerQueueItem {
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

export async function getManagerQueue(
  db: Db,
  m: ManagerProfile,
  opts: { branch?: string | null; channel?: string | null; limit?: number } = {},
): Promise<ManagerQueueItem[]> {
  requireCaseLevelAccess(m);
  const branch = branchScope(m, opts.branch ?? null);
  const rows = await db.query<Record<string, unknown>>(
    `select c.id, la.account_number, b.full_name, b.phone, b.city, br.code as branch, la.dpd, c.sma_bucket::text as sma,
            la.overdue_amount::text as overdue, c.risk_score::text as risk, c.risk_band::text as band,
            c.priority_score::text as priority, c.channel::text as channel, c.status::text as status,
            ag.id as agent_id, ag.full_name as agent, c.risk_reasons, c.priority_boosts
       from cases c ${BRANCH_JOIN} join borrowers b on b.id = la.borrower_id left join agents ag on ag.id = c.assigned_agent_id
      where ${BRANCH_WHERE} and c.status not in ('paid','closed') and ($2::text is null or c.channel::text = $2)
      order by c.priority_score desc nulls last, la.overdue_amount desc, c.id limit $3`,
    [branch, opts.channel ?? null, Math.min(opts.limit ?? 50, 200)],
  );
  return rows.rows.map((r) => ({
    caseId: Number(r.id),
    accountNumber: String(r.account_number),
    borrowerName: String(r.full_name),
    phoneMasked: maskPhone(String(r.phone)),
    city: String(r.city),
    branch: String(r.branch),
    dpd: n(r.dpd),
    smaBucket: String(r.sma),
    overdueAmount: n(r.overdue),
    riskScore: n(r.risk),
    riskBand: String(r.band),
    priority: n(r.priority),
    channel: String(r.channel),
    status: String(r.status),
    assignedAgent: r.agent_id === null ? null : { id: Number(r.agent_id), name: String(r.agent) },
    reasons: [...json<Array<{ text: string }>>(r.risk_reasons ?? "[]"), ...json<Array<{ text: string }>>(r.priority_boosts ?? "[]")].map((x) => x.text),
  }));
}

export async function getAuditTrail(db: Db, m: ManagerProfile, caseId?: number) {
  requireCaseLevelAccess(m);
  if (caseId !== undefined && m.role === "L2_MANAGER") {
    const c = await db.query<{ branch: string }>(`select br.code as branch from cases c ${BRANCH_JOIN} where c.id = $1`, [caseId]);
    if (!c.rows[0]) throw new NotFoundError("case not found");
    branchScope(m, c.rows[0].branch);
  }
  const entries = await readAuditLog(db, caseId === undefined ? {} : { entityType: "case", entityId: String(caseId) });
  const visible = caseId === undefined && m.role === "L2_MANAGER" ? [] : entries; // L2 sees per-case trails only
  return { chain: await verifyAuditLog(db), entries: visible.slice(-200).reverse() };
}

// ---------- escalations ----------

export async function getEscalations(
  db: Db,
  m: ManagerProfile,
  requested: string | null,
): Promise<Array<EscalationView & { canResolve: boolean }>> {
  requireCaseLevelAccess(m);
  const branch = branchScope(m, requested);
  const list = await listOpenEscalations(db, branch);
  // Complaints routed to the Level-1 manager (conduct, denied loans) are visible to the branch but not closable by it.
  return list.map((e) => ({ ...e, canResolve: m.role === "L1_MANAGER" || e.owner !== "L1_MANAGER" }));
}

export async function resolveEscalation(
  db: Db,
  m: ManagerProfile,
  escalationId: number,
  input: { note: string; disputeOutcome?: "UPHELD" | "REJECTED" },
) {
  requireCaseLevelAccess(m);
  return db.transaction(async (tx) => {
    const e = await tx.query<{ owner: string; branch: string }>(
      `select e.owner::text as owner, br.code as branch from escalations e join cases c on c.id = e.case_id ${BRANCH_JOIN}
        where e.id = $1`,
      [escalationId],
    );
    const row = e.rows[0];
    if (!row) throw new NotFoundError("escalation not found");
    branchScope(m, row.branch);
    if (row.owner === "L1_MANAGER" && m.role !== "L1_MANAGER") throw new ForbiddenError("this escalation is for the Level-1 manager");
    return resolveEscalationTx(tx, escalationId, input, `manager:${m.id}`);
  });
}
