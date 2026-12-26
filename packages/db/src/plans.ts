/** M64: units used this month, the owner's limits and the plan. Buyers' payments and the server's own budgets are kept apart. */
import { applyPlanEvent, choosePlan, istDate, monthAfter, nextCharge, NO_PLAN, PLAN_IDS, PLANS, planToday, type PlanEvent, type PlanId, type PlanState } from "@rinmukti/core";
import { appendAudit } from "./audit";
import type { Db } from "./client";
import { RuleError } from "./errors";

type Row = PlanState & { callsOn: boolean; callsLimit: number | null; emailsLimit: number | null };
const COLUMNS = `plan, paid_from::text as "from", paid_until::text as until, next_plan as next, pending_plan as pending, failed,
  calls_on as "callsOn", calls_limit as "callsLimit", emails_limit as "emailsLimit"`;

const read = async (db: Db, sellerId: number): Promise<Row> =>
  (await db.query<Row>(`select ${COLUMNS} from seller_plans where seller_id = $1`, [sellerId])).rows[0] ?? { ...NO_PLAN, callsOn: true, callsLimit: null, emailsLimit: null };
/** One change at a time for a business. */
async function hold(tx: Db, sellerId: number): Promise<Row> {
  await tx.query("insert into seller_plans (seller_id) values ($1) on conflict do nothing", [sellerId]);
  await tx.query("select 1 from seller_plans where seller_id = $1 for update", [sellerId]);
  return read(tx, sellerId);
}
const store = (tx: Db, sellerId: number, s: PlanState) => tx.query(
  "update seller_plans set plan = $2, paid_from = $3, paid_until = $4, next_plan = $5, pending_plan = $6, failed = $7 where seller_id = $1",
  [sellerId, s.plan, s.from, s.until, s.next, s.pending, s.failed]);

const isDemo = async (db: Db, sellerId: number) => (await db.query("select 1 from sellers where id = $1 and udyam_number like 'UDYAM-DEMO-%'", [sellerId])).rows.length > 0;

interface Units { used: number; reserved: number; free: number }
const month = (column: string) => `${column} >= date_trunc('month', $2::date)::date::timestamp at time zone 'Asia/Kolkata'`;
/**
 * Read from the calls and messages themselves, so a repeated report cannot count one twice.
 * used: it reached the provider, or may have. reserved: on its way, counted until the result is known. free: no result to pay for.
 */
const NOT_ANSWERED = "coalesce(v.reason, '') in ('Twilio · busy', 'Twilio · failed', 'Twilio · no-answer', 'Twilio · canceled', 'Twilio · rejected')";
const CALLS = `select count(*) filter (where v.state = 'closed' and not ${NOT_ANSWERED})::int as used, count(*) filter (where v.state = 'dialing')::int as reserved,
    count(*) filter (where v.state = 'closed' and ${NOT_ANSWERED})::int as free
  from voice_calls v join invoices i on i.id = v.invoice_id where i.seller_id = $1 and v.delivery = 'twilio' and ${month("v.attempted_at")}`;
// Codes a buyer asks for are not counted: a buyer must not be able to use up the business's reminders. They have their own daily limits.
const EMAILS = `select count(*) filter (where state in ('submitted', 'delivered', 'bounced', 'complained', 'unknown'))::int as used,
    count(*) filter (where state = 'sending')::int as reserved, count(*) filter (where state in ('failed', 'cancelled'))::int as free
  from (select delivery::text as state from reminder_messages where seller_id = $1 and delivery <> 'simulated' and ${month("sent_at")}) x`;
const units = async (db: Db, sql: string, sellerId: number, today: string) => (await db.query<Units>(sql, [sellerId, today])).rows[0]!;

const allowed = (row: Row, today: string, kind: "calls" | "emails") =>
  Math.min(PLANS[planToday(row, today)][kind], (kind === "calls" ? row.callsLimit : row.emailsLimit) ?? Infinity);

/**
 * Whether one more real call may be placed. Asked in the transaction that marks the call as being placed, which holds
 * this lock until then, so two runs cannot both take the last one.
 */
export async function callAllowed(tx: Db, sellerId: number, now: Date): Promise<"ok" | "off" | "used"> {
  await tx.query("select pg_advisory_xact_lock(64, $1::int)", [sellerId]);
  const row = await read(tx, sellerId), today = istDate(now);
  if (!row.callsOn) return "off";
  const u = await units(tx, CALLS, sellerId, today);
  return u.used + u.reserved < allowed(row, today, "calls") ? "ok" : "used";
}
/** The same for reminder emails. The caller holds the business's email lock. */
export async function emailAllowed(tx: Db, sellerId: number, today: string): Promise<boolean> {
  const u = await units(tx, EMAILS, sellerId, today);
  return u.used + u.reserved < allowed(await read(tx, sellerId), today, "emails");
}

export async function getUsage(db: Db, sellerId: number, now: Date) {
  const today = istDate(now), row = await read(db, sellerId), plan = planToday(row, today);
  const [calls, emails, demo] = [await units(db, CALLS, sellerId, today), await units(db, EMAILS, sellerId, today), await isDemo(db, sellerId)];
  const events = (await db.query<{ kind: "paid" | "failed"; plan: PlanId; amount: number; at: Date }>(
    "select kind, plan, amount::float8 as amount, created_at as at from plan_events where seller_id = $1 and used order by created_at desc, event_id limit 12", [sellerId])).rows;
  return {
    month: `${today.slice(0, 7)}-01`, startsAgain: monthAfter(`${today.slice(0, 7)}-01`), practice: demo,
    calls: { ...calls, on: row.callsOn, limit: row.callsLimit, included: PLANS[plan].calls, allowed: allowed(row, today, "calls") },
    emails: { ...emails, limit: row.emailsLimit, included: PLANS[plan].emails, allowed: allowed(row, today, "emails") },
    plan, until: plan === "PILOT" ? null : row.until, pending: row.pending, failed: row.failed, late: plan !== "PILOT" && today >= row.until!,
    ends: plan !== "PILOT" && row.next === "PILOT", next: nextCharge(row, today), events,
    plans: PLAN_IDS.map((id) => ({ id, ...PLANS[id] })),
  };
}
export type Usage = Awaited<ReturnType<typeof getUsage>>;

export async function setUsageLimits(db: Db, sellerId: number, input: { callsOn: boolean; calls: number | null; emails: number | null }, actor: string, at: Date) {
  await db.transaction(async (tx) => {
    await hold(tx, sellerId);
    await tx.query("update seller_plans set calls_on = $2, calls_limit = $3, emails_limit = $4 where seller_id = $1", [sellerId, input.callsOn, input.calls, input.emails]);
    await appendAudit(tx, { actor, action: "settings.usage_limits", entityType: "seller", entityId: sellerId, payload: input, at });
  });
}

/** The owner agrees to a plan at the price they were shown. Only the demo business can, because no plan is sold yet. */
export async function agreePlan(db: Db, sellerId: number, plan: PlanId, price: number, actor: string, at: Date) {
  if (!(await isDemo(db, sellerId))) throw new RuleError("Plans are not on sale yet. Nothing is charged.");
  if (price !== PLANS[plan].price) throw new RuleError("This has changed since you opened the page. Look at it again.");
  await db.transaction(async (tx) => {
    const before = await hold(tx, sellerId);
    await store(tx, sellerId, choosePlan(before, plan, istDate(at)));
    await appendAudit(tx, { actor, action: "plan.agreed", entityType: "seller", entityId: sellerId, payload: { plan, price, practice: true }, at });
  });
}

/** Takes one report about a charge. False when it was already here. */
export async function recordPlanEvent(db: Db, sellerId: number, id: string, e: PlanEvent, at: Date): Promise<boolean> {
  return db.transaction(async (tx) => {
    const after = applyPlanEvent(await hold(tx, sellerId), e);
    const fresh = await tx.query(
      `insert into plan_events (event_id, seller_id, kind, plan, amount, period, used, practice, created_at)
       values ($1, $2, $3, $4, $5, daterange($6::date, $7::date), $8, true, $9) on conflict do nothing returning 1`,
      [id, sellerId, e.kind, e.plan, PLANS[e.plan].price, e.from, e.until, after !== null, at]);
    if (!fresh.rows.length) return false;
    if (after) {
      await store(tx, sellerId, after);
      await appendAudit(tx, { actor: "system:plans", action: `plan.${e.kind}`, entityType: "seller", entityId: sellerId, payload: { plan: e.plan, from: e.from, practice: true }, at });
    }
    return true;
  });
}

/** The demo business plays the payment company: the next agreed charge goes through, or fails. */
export async function practiceCharge(db: Db, sellerId: number, kind: PlanEvent["kind"], id: string, at: Date) {
  if (!(await isDemo(db, sellerId))) throw new RuleError("Plans are not on sale yet. Nothing is charged.");
  const due = nextCharge(await read(db, sellerId), istDate(at));
  if (!due) throw new RuleError("There is no charge to practise.");
  await recordPlanEvent(db, sellerId, id, { kind, plan: due.plan, from: due.on, until: monthAfter(due.on) }, at);
}
