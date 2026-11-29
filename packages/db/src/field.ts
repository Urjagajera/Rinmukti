import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import {
  assessVisit,
  maskPhone,
  parseCompliancePolicy,
  type ComplianceContext,
  type CompliancePolicy,
  type ContactChannel,
  type ContactTarget,
  type GateDecision,
  type VisitPlace,
} from "@rinmukti/core";
import { appendAudit } from "./audit";
import type { Db } from "./client";
import { loadComplianceContext, requestContactTx } from "./compliance";
import { ForbiddenError, NotFoundError, RuleError } from "./errors";
export { ForbiddenError, NotFoundError, RuleError };
import { createPaymentLink, getCaseReceipts, getPaymentLinks, type PaymentGateway, type PaymentLinkView } from "./payments";
import { raiseDisputeTx, recordPromiseTx, type PromiseView } from "./promises";

// ---------- agent PINs (prototype sign-in) ----------

export function hashPin(pin: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(pin, salt, 32);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export function verifyPin(pin: string, stored: string | null): boolean {
  if (!stored) return false;
  const [algo, saltHex, hashHex] = stored.split("$");
  if (algo !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = scryptSync(pin, Buffer.from(saltHex, "hex"), expected.length);
  return timingSafeEqual(actual, expected);
}

export interface AgentProfile {
  id: number;
  employeeCode: string;
  fullName: string;
  agencyName: string | null;
  branchCode: string | null;
}

export async function agentLogin(db: Db, employeeCode: string, pin: string): Promise<AgentProfile | null> {
  const r = await db.query<Record<string, unknown>>(
    `select ag.id, ag.employee_code, ag.full_name, ag.pin_hash, ag.active, ra.name as agency_name, br.code as branch_code
       from agents ag left join recovery_agencies ra on ra.id = ag.agency_id left join branches br on br.id = ag.branch_id
      where ag.employee_code = $1`,
    [employeeCode.trim().toUpperCase()],
  );
  const a = r.rows[0];
  // Verify even when the agent is unknown, so response time doesn't reveal which codes exist.
  const ok = verifyPin(pin, (a?.pin_hash as string | undefined) ?? hashPin("not-a-real-pin"));
  if (!a || !ok || !a.active) return null;
  return {
    id: Number(a.id),
    employeeCode: String(a.employee_code),
    fullName: String(a.full_name),
    agencyName: a.agency_name === null ? null : String(a.agency_name),
    branchCode: a.branch_code === null ? null : String(a.branch_code),
  };
}

// ---------- access control ----------


async function assertAssigned(db: Db, agentId: number, caseId: number) {
  const r = await db.query<{ assigned_agent_id: number | null }>("select assigned_agent_id from cases where id = $1", [caseId]);
  if (!r.rows[0]) throw new NotFoundError(`case ${caseId} not found`);
  if (Number(r.rows[0].assigned_agent_id) !== agentId) throw new ForbiddenError("case is not assigned to this agent");
}

// ---------- worklist and case detail (borrower data masked for agents) ----------

export interface WorklistItem {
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
  /** Lets the phone evaluate the Compliance Gate offline; the server re-checks on sync. */
  compliance: ComplianceContext;
}

export interface Worklist {
  agent: AgentProfile;
  generatedAt: string;
  policy: CompliancePolicy;
  items: WorklistItem[];
}

const parseJson = <T>(v: unknown): T => (typeof v === "string" ? JSON.parse(v) : v) as T;

export async function getAgentWorklist(db: Db, agent: AgentProfile, now = new Date()): Promise<Worklist> {
  const settings = await db.query<{ value: unknown }>("select value from app_settings where key = 'compliance_policy'");
  const rows = await db.query<Record<string, unknown>>(
    `select c.id, la.account_number, b.full_name, b.phone, b.address_line, b.city, b.pincode, b.latitude, b.longitude,
            b.preferred_language, p.code as product, la.dpd, c.sma_bucket::text as sma_bucket,
            la.overdue_amount::text as overdue_amount, la.emi_amount::text as emi_amount,
            c.risk_score::text as risk_score, c.risk_band::text as risk_band, c.priority_score::text as priority_score,
            c.risk_reasons, c.status::text as status,
            (select max(v.checked_in_at) from visits v where v.case_id = c.id) as last_visit_at,
            (select p.amount_paise::text from promises p where p.case_id = c.id and p.status = 'OPEN') as promise_amount,
            (select p.promised_date from promises p where p.case_id = c.id and p.status = 'OPEN') as promise_date,
            (select count(*)::int from promises p where p.case_id = c.id and p.status in ('BROKEN','PARTLY_KEPT')
               and p.resolved_at >= now() - interval '90 days') as broken_90d
       from cases c
       join loan_accounts la on la.id = c.loan_account_id
       join borrowers b on b.id = la.borrower_id
       join portfolios p on p.id = la.portfolio_id
      where c.assigned_agent_id = $1 and c.status not in ('paid', 'closed')
      order by c.priority_score desc nulls last, la.overdue_amount desc, c.id`,
    [agent.id],
  );
  const items: WorklistItem[] = [];
  for (const r of rows.rows) {
    const caseId = Number(r.id);
    const compliance = await loadComplianceContext(db, caseId, {
      channel: "VISIT", target: "BORROWER", at: now, agentId: agent.id,
    });
    items.push({
      caseId,
      accountNumber: String(r.account_number),
      borrowerName: String(r.full_name),
      phoneMasked: maskPhone(String(r.phone)),
      address: String(r.address_line),
      city: String(r.city),
      pincode: String(r.pincode),
      location: r.latitude === null ? null : { lat: Number(r.latitude), lng: Number(r.longitude) },
      language: String(r.preferred_language),
      product: String(r.product),
      dpd: Number(r.dpd),
      smaBucket: String(r.sma_bucket),
      overdueAmount: Number(r.overdue_amount),
      emiAmount: Number(r.emi_amount),
      riskScore: Number(r.risk_score),
      riskBand: String(r.risk_band),
      priority: Number(r.priority_score),
      reasons: parseJson<Array<{ text: string; points: number }>>(r.risk_reasons ?? "[]").map(({ text, points }) => ({ text, points })),
      status: String(r.status),
      lastVisitAt: r.last_visit_at ? new Date(String(r.last_visit_at instanceof Date ? r.last_visit_at.toISOString() : r.last_visit_at)).toISOString() : null,
      openPromise: r.promise_amount === null || r.promise_amount === undefined
        ? null
        : {
            amountPaise: Number(r.promise_amount),
            promisedDate: r.promise_date instanceof Date ? r.promise_date.toISOString().slice(0, 10) : String(r.promise_date).slice(0, 10),
          },
      brokenPromises90d: Number(r.broken_90d ?? 0),
      compliance,
    });
  }
  return { agent, generatedAt: now.toISOString(), policy: parseCompliancePolicy(settings.rows[0]?.value), items };
}

export interface CaseHistoryEntry {
  at: string;
  kind: "contact" | "visit" | "note" | "payment" | "promise" | "dispute";
  title: string;
  detail: string;
}

export async function getCaseHistory(db: Db, agentId: number, caseId: number): Promise<CaseHistoryEntry[]> {
  await assertAssigned(db, agentId, caseId);
  const iso = (v: unknown) => (v instanceof Date ? v : new Date(String(v))).toISOString();
  const attempts = await db.query<Record<string, unknown>>(
    `select requested_at, channel::text as channel, allowed, checks from contact_attempts where case_id = $1`,
    [caseId],
  );
  const visits = await db.query<Record<string, unknown>>(
    `select checked_in_at, confidence::text as confidence, distance_m, integrity_flags, captured_offline, needs_review
       from visits where case_id = $1`,
    [caseId],
  );
  const notes = await db.query<Record<string, unknown>>(
    `select recorded_at, language, text, transcript_status, audio_seconds from borrower_notes where case_id = $1`,
    [caseId],
  );
  const payments = await db.query<Record<string, unknown>>(
    `select p.paid_at, p.amount_paise::text as amount, p.method, r.receipt_no
       from payments p left join receipts r on r.payment_id = p.id where p.case_id = $1`,
    [caseId],
  );
  const out: CaseHistoryEntry[] = [
    ...attempts.rows.map((r) => {
      const failed = parseJson<Array<{ passed: boolean; detail: string }>>(r.checks).filter((c) => !c.passed);
      return {
        at: iso(r.requested_at),
        kind: "contact" as const,
        title: `${String(r.channel)} ${r.allowed ? "allowed" : "blocked"}`,
        detail: failed.map((c) => c.detail).join("; "),
      };
    }),
    ...visits.rows.map((r) => {
      const flags = parseJson<Array<{ detail: string }>>(r.integrity_flags);
      return {
        at: iso(r.checked_in_at),
        kind: "visit" as const,
        title: `Visit check-in (${String(r.confidence).toLowerCase()} confidence)${r.captured_offline ? ", recorded offline" : ""}`,
        detail: [r.distance_m !== null ? `${r.distance_m} m from address` : null, ...flags.map((f) => f.detail),
          r.needs_review ? "Needs manager review" : null].filter(Boolean).join("; "),
      };
    }),
    ...notes.rows.map((r) => ({
      at: iso(r.recorded_at),
      kind: "note" as const,
      title: `Borrower note (${String(r.language)})${r.audio_seconds ? `, ${r.audio_seconds}s audio` : ""}`,
      detail: r.text ? String(r.text) : r.transcript_status === "pending" ? "Voice note, transcript pending" : "",
    })),
  ];
  const promises = await db.query<Record<string, unknown>>(
    `select made_at, amount_paise::text as amount, promised_date, status::text as status, taken_by from promises where case_id = $1`,
    [caseId],
  );
  for (const r of promises.rows) {
    const d = r.promised_date instanceof Date ? r.promised_date.toISOString().slice(0, 10) : String(r.promised_date).slice(0, 10);
    out.push({
      at: iso(r.made_at),
      kind: "promise",
      title: `Promise to pay ₹${(Number(r.amount) / 100).toLocaleString("en-IN")} by ${d}`,
      detail: `${String(r.status).toLowerCase().replace("_", " ")} · taken by ${String(r.taken_by)}`,
    });
  }
  const disputes = await db.query<Record<string, unknown>>(
    `select raised_at, reason::text as reason, note, status, outcome from disputes where case_id = $1`,
    [caseId],
  );
  for (const r of disputes.rows) {
    out.push({
      at: iso(r.raised_at),
      kind: "dispute",
      title: `Dispute: ${String(r.reason).toLowerCase().replace(/_/g, " ")}`,
      detail: `${String(r.note)} · ${String(r.status).toLowerCase()}${r.outcome ? ` (${String(r.outcome).toLowerCase()})` : ""}`,
    });
  }
  for (const r of payments.rows) {
    out.push({
      at: iso(r.paid_at),
      kind: "payment",
      title: `Payment confirmed by gateway: ₹${(Number(r.amount) / 100).toLocaleString("en-IN")}`,
      detail: [r.method ? `via ${String(r.method)}` : null, r.receipt_no ? `receipt ${String(r.receipt_no)}` : null].filter(Boolean).join(", "),
    });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

// ---------- idempotent actions ----------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Runs `work` once per clientActionId. A replay (network retry, outbox flushed twice) gets the
 * stored response. The placeholder row is inserted first, inside the same transaction, so a
 * concurrent duplicate waits for the first one to commit and then reads its result.
 */
async function once<T>(db: Db, agentId: number, clientActionId: string, kind: string, work: (tx: Db) => Promise<T>) {
  if (!UUID.test(clientActionId)) throw new Error("clientActionId must be a UUID");
  return db.transaction(async (tx) => {
    const claimed = await tx.query(
      `insert into client_actions (client_action_id, agent_id, kind, response) values ($1, $2, $3, 'null')
       on conflict (client_action_id) do nothing returning client_action_id`,
      [clientActionId, agentId, kind],
    );
    if (claimed.rows.length === 0) {
      const prev = await tx.query<{ agent_id: number; kind: string; response: unknown }>(
        "select agent_id, kind, response from client_actions where client_action_id = $1",
        [clientActionId],
      );
      const p = prev.rows[0]!;
      if (Number(p.agent_id) !== agentId || p.kind !== kind) throw new ForbiddenError("action id already used");
      return { replayed: true, result: parseJson<T>(p.response) };
    }
    const result = await work(tx);
    await tx.query("update client_actions set response = $2 where client_action_id = $1", [clientActionId, JSON.stringify(result)]);
    return { replayed: false, result };
  });
}

export interface ContactRequestInput {
  clientActionId: string;
  caseId: number;
  channel: Exclude<ContactChannel, "VISIT">;
  target: ContactTarget;
  at: Date;
}

export interface ContactResponse {
  decision: Pick<GateDecision, "allowed" | "blockedBy" | "checks"> & { nextAllowedAt: string | null };
  /** Revealed only when the gate allows a call. */
  dialNumber: string | null;
}

export async function agentRequestContact(db: Db, agentId: number, input: ContactRequestInput) {
  await assertAssigned(db, agentId, input.caseId);
  return once<ContactResponse>(db, agentId, input.clientActionId, "contact", async (tx) => {
    const g = await requestContactTx(tx, input.caseId, {
      channel: input.channel, target: input.target, at: input.at, agentId,
    }, `agent:${agentId}`);
    let dialNumber: string | null = null;
    if (g.allowed && input.channel === "CALL") {
      const p = await tx.query<{ phone: string }>(
        `select b.phone from cases c join loan_accounts la on la.id = c.loan_account_id join borrowers b on b.id = la.borrower_id
          where c.id = $1`,
        [input.caseId],
      );
      dialNumber = p.rows[0]!.phone;
    }
    return {
      decision: { allowed: g.allowed, blockedBy: g.blockedBy, checks: g.checks, nextAllowedAt: g.nextAllowedAt?.toISOString() ?? null },
      dialNumber,
    };
  });
}

export interface CheckInInput {
  clientActionId: string;
  caseId: number;
  at: Date;
  lat: number;
  lng: number;
  accuracyMeters: number | null;
  mocked: boolean | null;
  place: VisitPlace;
  /** True when the phone was offline and allowed the visit using its local copy of the rules. */
  capturedOffline: boolean;
}

export interface CheckInResponse {
  decision: ContactResponse["decision"];
  visitId: number | null;
  confidence: string | null;
  distanceMeters: number | null;
  flags: Array<{ code: string; severity: string; detail: string }>;
  needsReview: boolean;
}

/**
 * A visit check-in IS the visit contact: it passes the Compliance Gate at the check-in time.
 * - Online and blocked: no visit is recorded; the agent sees why.
 * - Queued offline and the server disagrees with the phone: the visit is kept (it happened)
 *   and flagged for manager review.
 */
export async function agentCheckIn(db: Db, agentId: number, input: CheckInInput, receivedAt = new Date()) {
  await assertAssigned(db, agentId, input.caseId);
  if (Math.abs(input.lat) > 90 || Math.abs(input.lng) > 180) throw new Error("invalid coordinates");
  return once<CheckInResponse>(db, agentId, input.clientActionId, "check_in", async (tx) => {
    const g = await requestContactTx(tx, input.caseId, {
      channel: "VISIT", target: "BORROWER", at: input.at, agentId, place: input.place,
    }, `agent:${agentId}`);
    const decision = { allowed: g.allowed, blockedBy: g.blockedBy, checks: g.checks, nextAllowedAt: g.nextAllowedAt?.toISOString() ?? null };
    if (!g.allowed && !input.capturedOffline) {
      return { decision, visitId: null, confidence: null, distanceMeters: null, flags: [], needsReview: false };
    }

    const b = await tx.query<{ latitude: number | null; longitude: number | null }>(
      `select b.latitude, b.longitude from cases c join loan_accounts la on la.id = c.loan_account_id
         join borrowers b on b.id = la.borrower_id where c.id = $1`,
      [input.caseId],
    );
    const prev = await tx.query<Record<string, unknown>>(
      `select checked_in_at, latitude, longitude, accuracy_m, mocked from visits
        where agent_id = $1 and checked_in_at < $2 order by checked_in_at desc limit 1`,
      [agentId, input.at.toISOString()],
    );
    const p = prev.rows[0];
    const bl = b.rows[0]!;
    const assessment = assessVisit({
      checkIn: { at: input.at, position: { lat: input.lat, lng: input.lng }, accuracyMeters: input.accuracyMeters, mocked: input.mocked },
      borrowerLocation: bl.latitude === null ? null : { lat: Number(bl.latitude), lng: Number(bl.longitude) },
      previousCheckIn: p
        ? {
            at: p.checked_in_at instanceof Date ? p.checked_in_at : new Date(String(p.checked_in_at)),
            position: { lat: Number(p.latitude), lng: Number(p.longitude) },
            accuracyMeters: p.accuracy_m === null ? null : Number(p.accuracy_m),
            mocked: p.mocked === null ? null : Boolean(p.mocked),
          }
        : null,
      receivedAt,
    });
    const needsReview = !g.allowed || assessment.confidence === "LOW";
    const v = await tx.query<{ id: number }>(
      `insert into visits (case_id, agent_id, contact_attempt_id, checked_in_at, received_at, latitude, longitude, accuracy_m,
                           mocked, place, distance_m, confidence, integrity_flags, captured_offline, needs_review)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) returning id`,
      [input.caseId, agentId, g.attemptId, input.at.toISOString(), receivedAt.toISOString(), input.lat, input.lng,
       input.accuracyMeters, input.mocked, input.place, assessment.distanceMeters, assessment.confidence,
       JSON.stringify(assessment.flags), input.capturedOffline, needsReview],
    );
    const visitId = Number(v.rows[0]!.id);
    await tx.query("update cases set status = 'in_progress', updated_at = now() where id = $1 and status = 'open'", [input.caseId]);
    await appendAudit(tx, {
      actor: `agent:${agentId}`,
      action: "visit.checked_in",
      entityType: "case",
      entityId: input.caseId,
      payload: {
        visitId, at: input.at.toISOString(), lat: input.lat, lng: input.lng, accuracyMeters: input.accuracyMeters,
        mocked: input.mocked, place: input.place, confidence: assessment.confidence,
        flags: assessment.flags.map((f) => f.code), capturedOffline: input.capturedOffline, gateAllowed: g.allowed, needsReview,
      },
    });
    return { decision, visitId, confidence: assessment.confidence, distanceMeters: assessment.distanceMeters, flags: assessment.flags, needsReview };
  });
}

export interface NoteInput {
  clientActionId: string;
  caseId: number;
  at: Date;
  language: "gu" | "hi" | "mr" | "en";
  text?: string;
  audioBase64?: string;
  audioMime?: string;
  audioSeconds?: number;
  visitId?: number;
}

export const MAX_AUDIO_BYTES = 2_000_000;

export async function agentAddNote(db: Db, agentId: number, input: NoteInput) {
  await assertAssigned(db, agentId, input.caseId);
  const text = input.text?.trim() || null;
  const audio = input.audioBase64 ? Buffer.from(input.audioBase64, "base64") : null;
  if (!text && !audio) throw new RuleError("a note needs text or audio");
  if (audio && audio.length > MAX_AUDIO_BYTES) throw new RuleError("audio is larger than 2 MB");
  if (text && text.length > 5000) throw new RuleError("note text is too long");
  return once<{ noteId: number; transcriptStatus: string }>(db, agentId, input.clientActionId, "note", async (tx) => {
    // Speech-to-text is plugged in with the Borrower Voice module; until then audio waits as "pending".
    const transcriptStatus = text ? "typed" : "pending";
    const n = await tx.query<{ id: number }>(
      `insert into borrower_notes (case_id, agent_id, visit_id, recorded_at, language, text, transcript_status, audio,
                                   audio_mime, audio_seconds)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
      [input.caseId, agentId, input.visitId ?? null, input.at.toISOString(), input.language, text, transcriptStatus,
       audio, audio ? input.audioMime ?? "audio/m4a" : null, input.audioSeconds ?? null],
    );
    const noteId = Number(n.rows[0]!.id);
    await appendAudit(tx, {
      actor: `agent:${agentId}`,
      action: "note.added",
      entityType: "case",
      entityId: input.caseId,
      payload: {
        noteId, at: input.at.toISOString(), language: input.language, textSha256: text ? sha256(text) : null,
        audioSha256: audio ? sha256(audio) : null, audioBytes: audio?.length ?? 0,
      },
    });
    return { noteId, transcriptStatus };
  });
}

const sha256 = (d: string | Buffer) => createHash("sha256").update(d).digest("hex");

// ---------- payments from the field ----------

/**
 * Creates a payment link the agent can show as a QR code or send. Idempotent per clientActionId.
 * The gateway call is made outside a transaction, so the id is checked before and recorded after.
 */
export async function agentCreatePaymentLink(
  db: Db,
  gateway: PaymentGateway,
  agentId: number,
  input: { clientActionId: string; caseId: number; amountPaise: number },
): Promise<{ replayed: boolean; result: PaymentLinkView }> {
  if (!UUID.test(input.clientActionId)) throw new Error("clientActionId must be a UUID");
  await assertAssigned(db, agentId, input.caseId);
  const prev = await db.query<{ agent_id: number; response: unknown }>(
    "select agent_id, response from client_actions where client_action_id = $1",
    [input.clientActionId],
  );
  if (prev.rows[0]) {
    if (Number(prev.rows[0].agent_id) !== agentId) throw new ForbiddenError("action id already used");
    return { replayed: true, result: parseJson<PaymentLinkView>(prev.rows[0].response) };
  }
  const link = await createPaymentLink(db, gateway, { caseId: input.caseId, amountPaise: input.amountPaise, actor: `agent:${agentId}` });
  const saved = await db.query(
    `insert into client_actions (client_action_id, agent_id, kind, response) values ($1, $2, 'payment_link', $3)
     on conflict (client_action_id) do nothing returning client_action_id`,
    [input.clientActionId, agentId, JSON.stringify(link)],
  );
  if (!saved.rows[0]) {
    const other = await db.query<{ response: unknown }>("select response from client_actions where client_action_id = $1", [input.clientActionId]);
    return { replayed: true, result: parseJson<PaymentLinkView>(other.rows[0]!.response) };
  }
  return { replayed: false, result: link };
}

export async function agentCasePayments(db: Db, agentId: number, caseId: number) {
  await assertAssigned(db, agentId, caseId);
  const status = await db.query<{ status: string }>("select status::text as status from cases where id = $1", [caseId]);
  return { caseStatus: status.rows[0]!.status, links: await getPaymentLinks(db, caseId), receipts: await getCaseReceipts(db, caseId) };
}

// ---------- promises and disputes from the field ----------

export async function agentRecordPromise(
  db: Db,
  agentId: number,
  input: { clientActionId: string; caseId: number; amountPaise: number; promisedDate: string; note?: string; source: "field_visit" | "call" },
  now = new Date(),
) {
  await assertAssigned(db, agentId, input.caseId);
  return once<PromiseView>(db, agentId, input.clientActionId, "promise", (tx) =>
    recordPromiseTx(
      tx,
      { caseId: input.caseId, amountPaise: input.amountPaise, promisedDate: input.promisedDate, source: input.source, note: input.note },
      `agent:${agentId}`,
      now,
    ),
  );
}

export async function agentRaiseDispute(
  db: Db,
  agentId: number,
  input: { clientActionId: string; caseId: number; reason: Parameters<typeof raiseDisputeTx>[1]["reason"]; note: string },
  now = new Date(),
) {
  await assertAssigned(db, agentId, input.caseId);
  return once(db, agentId, input.clientActionId, "dispute", (tx) =>
    raiseDisputeTx(tx, { caseId: input.caseId, reason: input.reason, note: input.note }, `agent:${agentId}`, now),
  );
}
