import {
  evaluateContact,
  istDate,
  parseCompliancePolicy,
  type ComplianceContext,
  type ContactChannel,
  type ContactRequest,
  type GateDecision,
  type PauseReason,
} from "@rinmukti/core";
import { appendAudit } from "./audit";
import type { Db } from "./client";

const toDate = (v: unknown) => (v instanceof Date ? v : new Date(String(v)));
const toIsoDay = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

/** Gathers everything the gate needs for one case at one moment. */
export async function loadComplianceContext(db: Db, caseId: number, req: ContactRequest): Promise<ComplianceContext> {
  const c = await db.query<Record<string, unknown>>(
    `select c.status::text as status, c.assigned_agent_id, b.id as borrower_id, b.state
       from cases c join loan_accounts la on la.id = c.loan_account_id join borrowers b on b.id = la.borrower_id
      where c.id = $1`,
    [caseId],
  );
  const row = c.rows[0];
  if (!row) throw new Error(`case ${caseId} not found`);
  const borrowerId = Number(row.borrower_id);
  const at = req.at.toISOString();

  let agent: ComplianceContext["agent"] = null;
  if (req.agentId !== undefined) {
    const a = await db.query<Record<string, unknown>>(
      `select ag.id, ag.active, ag.agency_id, coalesce(ra.active, true) as agency_active,
              ag.iibf_valid_until, ag.engaged_on
         from agents ag left join recovery_agencies ra on ra.id = ag.agency_id where ag.id = $1`,
      [req.agentId],
    );
    const r = a.rows[0];
    if (r) {
      agent = {
        id: Number(r.id),
        active: Boolean(r.active),
        agencyId: r.agency_id === null ? null : Number(r.agency_id),
        agencyActive: Boolean(r.agency_active),
        iibfValidUntil: r.iibf_valid_until === null ? null : toIsoDay(r.iibf_valid_until),
        engagedOn: toIsoDay(r.engaged_on),
      };
    }
  }

  const pref = await db.query<Record<string, unknown>>(
    `select to_char(window_start, 'HH24:MI') as ws, to_char(window_end, 'HH24:MI') as we, chosen_place
       from borrower_contact_preferences where borrower_id = $1`,
    [borrowerId],
  );
  const p = pref.rows[0];

  const meetings = await db.query<{ outcome: string }>(
    `select outcome::text from chosen_place_meetings
      where case_id = $1 and outcome in ('ATTENDED', 'NO_SHOW') and scheduled_at <= $2
      order by scheduled_at desc limit 20`,
    [caseId, at],
  );
  let noShows = 0;
  for (const m of meetings.rows) {
    if (m.outcome !== "NO_SHOW") break;
    noShows++;
  }

  const auths = await db.query<Record<string, unknown>>(
    `select valid_from, valid_to from borrower_contact_authorisations
      where borrower_id = $1 and valid_to >= $2::timestamptz - interval '1 day' and valid_from <= $2::timestamptz + interval '14 days'`,
    [borrowerId, at],
  );
  const pauses = await db.query<Record<string, unknown>>(
    `select reason::text, until_date from contact_pauses
      where case_id = $1 and from_date <= $2::date and until_date >= $2::date order by until_date desc`,
    [caseId, istDate(req.at)],
  );
  let intimation: Date | null = null;
  if (agent?.agencyId != null) {
    const i = await db.query<Record<string, unknown>>(
      `select max(sent_at) as sent_at from agency_intimations where case_id = $1 and agency_id = $2 and sent_at <= $3`,
      [caseId, agent.agencyId, at],
    );
    intimation = i.rows[0]?.sent_at ? toDate(i.rows[0].sent_at) : null;
  }
  const recent = await db.query<Record<string, unknown>>(
    `select channel::text, requested_at from contact_attempts
      where case_id = $1 and allowed and requested_at > $2::timestamptz - interval '8 days' and requested_at <= $2`,
    [caseId, at],
  );

  return {
    caseStatus: String(row.status),
    borrowerState: String(row.state),
    assignedAgentId: row.assigned_agent_id === null ? null : Number(row.assigned_agent_id),
    agent,
    preferredWindow: p?.ws ? { start: String(p.ws), end: String(p.we) } : null,
    hasChosenPlace: !!p?.chosen_place,
    consecutiveNoShowsAtChosenPlace: noShows,
    borrowerAuthorisations: auths.rows.map((r) => ({ from: toDate(r.valid_from), to: toDate(r.valid_to) })),
    activePauses: pauses.rows.map((r) => ({ reason: r.reason as PauseReason, until: toIsoDay(r.until_date) })),
    agencyIntimationSentAt: intimation,
    recentContacts: recent.rows.map((r) => ({ channel: r.channel as ContactChannel, at: toDate(r.requested_at) })),
  };
}

export interface GateResult extends GateDecision {
  attemptId: number;
  auditSeq: number;
}

/**
 * The single entry point for any outbound contact. Evaluates the gate, records the attempt and
 * an audit entry in one transaction, and returns the decision. Callers must only proceed when
 * `allowed` is true.
 */
export async function requestContact(db: Db, caseId: number, req: ContactRequest, actor: string): Promise<GateResult> {
  return db.transaction((tx) => requestContactTx(tx, caseId, req, actor));
}

/** Same as requestContact, for callers that already hold a transaction (e.g. visit check-in). */
export async function requestContactTx(tx: Db, caseId: number, req: ContactRequest, actor: string): Promise<GateResult> {
  {
    // Lock the case so two simultaneous requests can't both slip under a frequency cap.
    await tx.query("select id from cases where id = $1 for update", [caseId]);
    const settings = await tx.query<{ value: unknown }>("select value from app_settings where key = 'compliance_policy'");
    const policy = parseCompliancePolicy(settings.rows[0]?.value);
    const ctx = await loadComplianceContext(tx, caseId, req);
    const decision = evaluateContact(req, ctx, policy);

    const audit = await appendAudit(tx, {
      actor,
      action: decision.allowed ? "contact.allowed" : "contact.blocked",
      entityType: "case",
      entityId: caseId,
      payload: {
        channel: req.channel,
        target: req.target,
        place: req.place ?? null,
        agentId: req.agentId ?? null,
        requestedAt: req.at.toISOString(),
        blockedBy: decision.blockedBy,
        checks: decision.checks.map((c) => ({ rule: c.rule, passed: c.passed, detail: c.detail })),
        nextAllowedAt: decision.nextAllowedAt?.toISOString() ?? null,
      },
    });
    const attempt = await tx.query<{ id: number }>(
      `insert into contact_attempts (case_id, channel, target, place, agent_id, requested_at, allowed, blocked_by,
                                     checks, next_allowed_at, audit_seq)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning id`,
      [caseId, req.channel, req.target, req.place ?? null, req.agentId ?? null, req.at.toISOString(), decision.allowed,
       decision.blockedBy, JSON.stringify(decision.checks), decision.nextAllowedAt?.toISOString() ?? null, audit.seq],
    );
    return { ...decision, attemptId: Number(attempt.rows[0]!.id), auditSeq: audit.seq };
  }
}

// ---------- recording what borrowers asked for and what happened (each one audited) ----------

export async function setContactPreference(
  db: Db,
  borrowerId: number,
  pref: { windowStart?: string; windowEnd?: string; chosenPlace?: string; source: string },
  actor: string,
) {
  return db.transaction(async (tx) => {
    await tx.query(
      `insert into borrower_contact_preferences (borrower_id, window_start, window_end, chosen_place, source)
       values ($1, $2, $3, $4, $5)
       on conflict (borrower_id) do update set window_start = excluded.window_start, window_end = excluded.window_end,
         chosen_place = excluded.chosen_place, source = excluded.source, updated_at = now()`,
      [borrowerId, pref.windowStart ?? null, pref.windowEnd ?? null, pref.chosenPlace ?? null, pref.source],
    );
    await appendAudit(tx, { actor, action: "preference.set", entityType: "borrower", entityId: borrowerId, payload: pref });
  });
}

export async function recordContactAuthorisation(
  db: Db,
  borrowerId: number,
  a: { from: Date; to: Date; note: string },
  actor: string,
) {
  return db.transaction(async (tx) => {
    await tx.query(
      `insert into borrower_contact_authorisations (borrower_id, valid_from, valid_to, note, recorded_by)
       values ($1, $2, $3, $4, $5)`,
      [borrowerId, a.from.toISOString(), a.to.toISOString(), a.note, actor],
    );
    await appendAudit(tx, {
      actor,
      action: "authorisation.recorded",
      entityType: "borrower",
      entityId: borrowerId,
      payload: { from: a.from.toISOString(), to: a.to.toISOString(), note: a.note },
    });
  });
}

export async function recordPause(
  db: Db,
  caseId: number,
  p: { reason: PauseReason; fromDate: string; untilDate: string; note?: string },
  actor: string,
) {
  return db.transaction(async (tx) => {
    await tx.query(
      `insert into contact_pauses (case_id, reason, from_date, until_date, note, recorded_by)
       values ($1, $2, $3, $4, $5, $6)`,
      [caseId, p.reason, p.fromDate, p.untilDate, p.note ?? null, actor],
    );
    await appendAudit(tx, { actor, action: "pause.recorded", entityType: "case", entityId: caseId, payload: p });
  });
}

export async function recordMeeting(
  db: Db,
  caseId: number,
  m: { scheduledAt: Date; outcome: "ATTENDED" | "NO_SHOW" | "CANCELLED" | "SCHEDULED" },
  actor: string,
) {
  return db.transaction(async (tx) => {
    await tx.query("insert into chosen_place_meetings (case_id, scheduled_at, outcome) values ($1, $2, $3)", [
      caseId,
      m.scheduledAt.toISOString(),
      m.outcome,
    ]);
    await appendAudit(tx, {
      actor,
      action: "meeting.recorded",
      entityType: "case",
      entityId: caseId,
      payload: { scheduledAt: m.scheduledAt.toISOString(), outcome: m.outcome },
    });
  });
}

export async function recordAgencyIntimation(
  db: Db,
  caseId: number,
  i: { agencyId: number; channel: "SMS" | "EMAIL" | "WHATSAPP"; sentAt: Date },
  actor: string,
) {
  return db.transaction(async (tx) => {
    await tx.query("insert into agency_intimations (case_id, agency_id, channel, sent_at) values ($1, $2, $3, $4)", [
      caseId,
      i.agencyId,
      i.channel,
      i.sentAt.toISOString(),
    ]);
    await appendAudit(tx, {
      actor,
      action: "agency_intimation.sent",
      entityType: "case",
      entityId: caseId,
      payload: { agencyId: i.agencyId, channel: i.channel, sentAt: i.sentAt.toISOString() },
    });
  });
}

/** Minimal assignment for now; allocation by pin code, DPD bucket and workload comes in a later module. */
export async function assignAgent(db: Db, caseId: number, agentId: number, actor: string) {
  return db.transaction(async (tx) => {
    await tx.query("update cases set assigned_agent_id = $2, updated_at = now(), version = version + 1 where id = $1", [
      caseId,
      agentId,
    ]);
    await appendAudit(tx, { actor, action: "case.assigned", entityType: "case", entityId: caseId, payload: { agentId } });
  });
}
