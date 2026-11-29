import {
  DEFAULT_PROMISE_POLICY,
  disputeOwner,
  evaluatePromise,
  istDate,
  nextActionForBroken,
  validateNewPromise,
  type DisputeReason,
} from "@rinmukti/core";
import { appendAudit } from "./audit";
import type { Db } from "./client";
import { NotFoundError, RuleError } from "./errors";
import { scoreCases } from "./scoring";

const iso = (v: unknown) => (v instanceof Date ? v : new Date(String(v))).toISOString();
const day = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

export interface PromiseView {
  id: number;
  caseId: number;
  amountPaise: number;
  promisedDate: string;
  status: string;
  paidPaise: number;
  takenBy: string;
  source: string;
  note: string | null;
  madeAt: string;
}

const toPromise = (r: Record<string, unknown>): PromiseView => ({
  id: Number(r.id),
  caseId: Number(r.case_id),
  amountPaise: Number(r.amount_paise),
  promisedDate: day(r.promised_date),
  status: String(r.status),
  paidPaise: Number(r.paid_paise),
  takenBy: String(r.taken_by),
  source: String(r.source),
  note: r.note === null ? null : String(r.note),
  madeAt: iso(r.made_at),
});

/** Records a promise to pay. Any earlier open promise on the case is cancelled (superseded). Run in a transaction. */
export async function recordPromiseTx(
  tx: Db,
  input: { caseId: number; amountPaise: number; promisedDate: string; source: string; note?: string },
  actor: string,
  now = new Date(),
): Promise<PromiseView> {
  const c = await tx.query<{ status: string; max_paise: string }>(
    `select c.status::text as status, ((la.overdue_amount + la.outstanding_principal) * 100)::bigint::text as max_paise
       from cases c join loan_accounts la on la.id = c.loan_account_id where c.id = $1 for update of c`,
    [input.caseId],
  );
  const row = c.rows[0];
  if (!row) throw new NotFoundError("case not found");
  if (row.status === "paid" || row.status === "closed") throw new RuleError(`case is already ${row.status}`);
  if (row.status === "disputed") throw new RuleError("case has an open dispute; resolve it before taking a promise");
  const v = validateNewPromise(
    { amountPaise: input.amountPaise, promisedDate: input.promisedDate, maxAmountPaise: Number(row.max_paise) },
    istDate(now),
  );
  if (!v.ok) throw new RuleError(v.problem!);

  const superseded = await tx.query<{ id: number }>(
    `update promises set status = 'CANCELLED', resolved_at = $2 where case_id = $1 and status = 'OPEN' returning id`,
    [input.caseId, now.toISOString()],
  );
  const p = await tx.query<Record<string, unknown>>(
    `insert into promises (case_id, amount_paise, promised_date, source, taken_by, note, made_at)
     values ($1, $2, $3, $4, $5, $6, $7) returning *`,
    [input.caseId, input.amountPaise, input.promisedDate, input.source, actor, input.note?.trim() || null, now.toISOString()],
  );
  await tx.query("update cases set status = 'promise_to_pay', updated_at = now(), version = version + 1 where id = $1", [input.caseId]);
  const view = toPromise(p.rows[0]!);
  await appendAudit(tx, {
    actor,
    action: "promise.recorded",
    entityType: "case",
    entityId: input.caseId,
    payload: {
      promiseId: view.id, amountPaise: view.amountPaise, promisedDate: view.promisedDate, source: view.source,
      supersededPromiseIds: superseded.rows.map((r) => Number(r.id)),
    },
  });
  return view;
}

export async function recordPromise(
  db: Db,
  input: Parameters<typeof recordPromiseTx>[1],
  actor: string,
  now = new Date(),
) {
  return db.transaction((tx) => recordPromiseTx(tx, input, actor, now));
}

export interface PromiseCheckResult {
  checked: number;
  kept: number;
  broken: number;
  escalations: number;
}

/**
 * Settles open promises against gateway-confirmed payments. Kept promises close at once; promises past
 * their date + grace become BROKEN or PARTLY_KEPT and raise an escalation with the next action.
 * Pass caseId to settle one case (e.g. right after a payment is confirmed). Run in a transaction.
 */
export async function checkPromisesTx(tx: Db, now = new Date(), caseId?: number): Promise<PromiseCheckResult> {
  const policy = DEFAULT_PROMISE_POLICY;
  const today = istDate(now);
  const open = await tx.query<Record<string, unknown>>(
    `select p.id, p.case_id, p.amount_paise::text as amount, p.promised_date, p.made_at, c.channel::text as channel,
            (select coalesce(sum(pay.amount_paise), 0) from payments pay
              where pay.case_id = p.case_id and pay.confirmed_at >= p.made_at)::text as paid
       from promises p join cases c on c.id = p.case_id
      where p.status = 'OPEN' and ($1::bigint is null or p.case_id = $1)
      order by p.id
      for update of p`,
    [caseId ?? null],
  );
  const result: PromiseCheckResult = { checked: open.rows.length, kept: 0, broken: 0, escalations: 0 };
  const touched = new Set<number>();

  for (const r of open.rows) {
    const promiseId = Number(r.id);
    const cid = Number(r.case_id);
    const paid = Number(r.paid);
    const status = evaluatePromise({ amountPaise: Number(r.amount), promisedDate: day(r.promised_date), paidSinceMadePaise: paid }, today, policy);
    if (status === "OPEN") continue;

    await tx.query("update promises set status = $2, paid_paise = $3, resolved_at = $4 where id = $1", [
      promiseId, status, paid, now.toISOString(),
    ]);
    touched.add(cid);

    if (status === "KEPT") {
      result.kept++;
      await tx.query(
        "update cases set status = 'in_progress', updated_at = now(), version = version + 1 where id = $1 and status = 'promise_to_pay'",
        [cid],
      );
      await appendAudit(tx, { actor: "system:promises", action: "promise.kept", entityType: "case", entityId: cid, payload: { promiseId, paidPaise: paid } });
      continue;
    }

    result.broken++;
    const recent = await tx.query<{ n: number }>(
      `select count(*)::int as n from promises
        where case_id = $1 and status in ('BROKEN', 'PARTLY_KEPT') and resolved_at >= $2::timestamptz - make_interval(days => $3)`,
      [cid, now.toISOString(), policy.repeatWindowDays],
    );
    const brokenInWindow = recent.rows[0]!.n;
    const next = nextActionForBroken(
      { brokenInWindow, channel: r.channel === "DIGITAL" ? "DIGITAL" : "FIELD", partlyPaid: status === "PARTLY_KEPT" },
      policy,
    );
    await tx.query(
      `update cases set status = 'in_progress', updated_at = now(), version = version + 1
              ${next.moveToField ? ", channel = 'FIELD', channel_reason = 'Promise missed on the digital track', channel_override = 'FIELD', channel_override_reason = 'Promise missed on the digital track'" : ""}
        where id = $1 and status = 'promise_to_pay'`,
      [cid],
    );
    const esc = await tx.query<{ id: number }>(
      `insert into escalations (case_id, kind, promise_id, owner, next_action, created_at)
       values ($1, 'BROKEN_PROMISE', $2, $3, $4, $5) on conflict do nothing returning id`,
      [cid, promiseId, next.owner, next.action, now.toISOString()],
    );
    if (esc.rows[0]) result.escalations++;
    await appendAudit(tx, {
      actor: "system:promises",
      action: status === "PARTLY_KEPT" ? "promise.partly_kept" : "promise.broken",
      entityType: "case",
      entityId: cid,
      payload: { promiseId, paidPaise: paid, brokenInWindow, owner: next.owner, nextAction: next.action, movedToField: next.moveToField },
    });
  }

  // Broken promises raise the risk score (the factor was already in the formula).
  if (result.broken > 0) await scoreCases(tx, [...touched]);
  return result;
}

export async function checkPromises(db: Db, now = new Date(), caseId?: number) {
  return db.transaction((tx) => checkPromisesTx(tx, now, caseId));
}

export async function listPromises(db: Db, caseId: number): Promise<PromiseView[]> {
  const r = await db.query<Record<string, unknown>>("select * from promises where case_id = $1 order by made_at desc", [caseId]);
  return r.rows.map(toPromise);
}

// ---------- disputes ----------

export async function raiseDisputeTx(
  tx: Db,
  input: { caseId: number; reason: DisputeReason; note: string },
  actor: string,
  now = new Date(),
) {
  const note = input.note.trim();
  if (note.length < 3) throw new RuleError("describe the dispute in a few words");
  const c = await tx.query<{ status: string }>("select status::text as status from cases where id = $1 for update", [input.caseId]);
  const row = c.rows[0];
  if (!row) throw new NotFoundError("case not found");
  if (row.status === "disputed") throw new RuleError("case already has an open dispute");
  if (row.status === "paid" || row.status === "closed") throw new RuleError(`case is already ${row.status}`);

  // An open promise no longer stands while the borrower disputes the debt.
  await tx.query(`update promises set status = 'CANCELLED', resolved_at = $2 where case_id = $1 and status = 'OPEN'`, [
    input.caseId, now.toISOString(),
  ]);
  const d = await tx.query<{ id: number }>(
    `insert into disputes (case_id, reason, note, raised_by, status_before, raised_at) values ($1, $2, $3, $4, $5, $6) returning id`,
    [input.caseId, input.reason, note, actor, row.status === "promise_to_pay" ? "in_progress" : row.status, now.toISOString()],
  );
  const disputeId = Number(d.rows[0]!.id);
  const route = disputeOwner(input.reason);
  await tx.query(
    `insert into escalations (case_id, kind, dispute_id, owner, next_action, created_at) values ($1, 'DISPUTE', $2, $3, $4, $5)`,
    [input.caseId, disputeId, route.owner, route.action, now.toISOString()],
  );
  // The Compliance Gate already holds all recovery contact on a disputed case.
  await tx.query("update cases set status = 'disputed', updated_at = now(), version = version + 1 where id = $1", [input.caseId]);
  await appendAudit(tx, {
    actor,
    action: "dispute.raised",
    entityType: "case",
    entityId: input.caseId,
    payload: { disputeId, reason: input.reason, owner: route.owner },
  });
  return { disputeId, owner: route.owner, nextAction: route.action };
}

export async function raiseDispute(db: Db, input: Parameters<typeof raiseDisputeTx>[1], actor: string, now = new Date()) {
  return db.transaction((tx) => raiseDisputeTx(tx, input, actor, now));
}

// ---------- escalations (manager side) ----------

export interface EscalationView {
  id: number;
  caseId: number;
  kind: string;
  owner: string;
  nextAction: string;
  createdAt: string;
  borrowerName: string;
  city: string;
  branch: string;
  assignedAgent: string | null;
  overdueAmount: number;
  promise: { amountPaise: number; promisedDate: string; paidPaise: number; status: string } | null;
  dispute: { reason: string; note: string } | null;
}

export async function listOpenEscalations(db: Db, branch: string | null): Promise<EscalationView[]> {
  const r = await db.query<Record<string, unknown>>(
    `select e.id, e.case_id, e.kind, e.owner::text as owner, e.next_action, e.created_at,
            b.full_name, b.city, br.code as branch, ag.full_name as agent, la.overdue_amount::text as overdue,
            p.amount_paise::text as p_amount, p.promised_date, p.paid_paise::text as p_paid, p.status::text as p_status,
            d.reason::text as d_reason, d.note as d_note
       from escalations e
       join cases c on c.id = e.case_id
       join loan_accounts la on la.id = c.loan_account_id
       join borrowers b on b.id = la.borrower_id
       join branches br on br.id = la.branch_id
       left join agents ag on ag.id = c.assigned_agent_id
       left join promises p on p.id = e.promise_id
       left join disputes d on d.id = e.dispute_id
      where e.status = 'OPEN' and ($1::text is null or br.code = $1)
      order by case e.owner when 'L1_MANAGER' then 0 when 'L2_MANAGER' then 1 else 2 end, e.created_at`,
    [branch],
  );
  return r.rows.map((x) => ({
    id: Number(x.id),
    caseId: Number(x.case_id),
    kind: String(x.kind),
    owner: String(x.owner),
    nextAction: String(x.next_action),
    createdAt: iso(x.created_at),
    borrowerName: String(x.full_name),
    city: String(x.city),
    branch: String(x.branch),
    assignedAgent: x.agent === null ? null : String(x.agent),
    overdueAmount: Number(x.overdue),
    promise: x.p_amount === null
      ? null
      : { amountPaise: Number(x.p_amount), promisedDate: day(x.promised_date), paidPaise: Number(x.p_paid), status: String(x.p_status) },
    dispute: x.d_reason === null ? null : { reason: String(x.d_reason), note: String(x.d_note) },
  }));
}

/**
 * Closes an escalation with a note. For a dispute, the outcome also resolves the dispute and lifts the
 * contact hold (UPHELD = the borrower was right; the manager then corrects the account outside this flow).
 */
export async function resolveEscalationTx(
  tx: Db,
  escalationId: number,
  input: { note: string; disputeOutcome?: "UPHELD" | "REJECTED" },
  actor: string,
  now = new Date(),
) {
  const note = input.note.trim();
  if (note.length < 3) throw new RuleError("add a short note on what was done");
  const e = await tx.query<{ case_id: number; kind: string; dispute_id: number | null; status: string }>(
    "select case_id, kind, dispute_id, status from escalations where id = $1 for update",
    [escalationId],
  );
  const row = e.rows[0];
  if (!row) throw new NotFoundError("escalation not found");
  if (row.status !== "OPEN") throw new RuleError("escalation already resolved");
  if (row.kind === "DISPUTE" && !input.disputeOutcome) throw new RuleError("a dispute needs an outcome: UPHELD or REJECTED");

  await tx.query(
    "update escalations set status = 'RESOLVED', resolved_at = $2, resolved_by = $3, resolution_note = $4 where id = $1",
    [escalationId, now.toISOString(), actor, note],
  );
  if (row.kind === "DISPUTE" && row.dispute_id !== null) {
    const d = await tx.query<{ status_before: string }>(
      `update disputes set status = 'RESOLVED', outcome = $2, resolved_at = $3, resolved_by = $4 where id = $1 returning status_before`,
      [row.dispute_id, input.disputeOutcome, now.toISOString(), actor],
    );
    await tx.query("update cases set status = $2::case_status, updated_at = now(), version = version + 1 where id = $1 and status = 'disputed'", [
      row.case_id, d.rows[0]!.status_before,
    ]);
  }
  await appendAudit(tx, {
    actor,
    action: "escalation.resolved",
    entityType: "case",
    entityId: Number(row.case_id),
    payload: { escalationId, kind: row.kind, note, disputeOutcome: input.disputeOutcome ?? null },
  });
  return { caseId: Number(row.case_id) };
}
