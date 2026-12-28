import { addDays, istDate } from "@rinmukti/core";
import { appendAudit } from "./audit";
import type { Db } from "./client";
import { RuleError } from "./errors";

export type Step = { date: string; paise: number };
type Plan = {
  id: number;
  invoice: number;
  buyer: number;
  name: string;
  bill: string;
  status: string;
  note: string | null;
  total: number;
  base: number;
  paid: number;
  amount: number;
  schedule: Step[];
  missed: string | null;
  code: string;
  proposedBy: "buyer" | "owner";
  /** Who said yes or no. A plan the owner added as already agreed has "owner" for both. */
  answeredBy: "buyer" | "owner" | null;
  requestedOn: string;
  answeredOn: string | null;
};
export const MAX_INSTALLMENTS = 12;

export function splitBalance(total: number, dates: string[], amounts: string[], today: string): Step[] {
  if (dates.length < 2 || dates.length > MAX_INSTALLMENTS || amounts.length !== dates.length)
    throw new RuleError("Choose 2 to 12 installments.");
  const equal = amounts.every((a) => !a);
  const share = Math.floor(total / dates.length);
  const schedule = dates.map((date, k) => {
    if (
      !/^\d{4}-\d\d-\d\d$/.test(date) ||
      !Number.isFinite(Date.parse(date)) ||
      addDays(date, 0) !== date ||
      date <= (dates[k - 1] ?? today) ||
      date > addDays(today, 365)
    )
      throw new RuleError("Enter increasing dates starting tomorrow, within one year.");
    const value = amounts[k]!;
    if (!equal && !/^\d{1,12}(\.\d{1,2})?$/.test(value))
      throw new RuleError("Fill every amount or leave all amounts blank for an equal split.");
    const paise = equal ? (k === dates.length - 1 ? total - k * share : share) : Math.round(Number(value) * 100);
    if (paise < 100) throw new RuleError("Each installment must be at least ₹1.");
    return { date, paise };
  });
  if (schedule.reduce((n, s) => n + s.paise, 0) !== total)
    throw new RuleError("Installments must add up to the exact unpaid balance.");
  return schedule;
}

/** Saves the plan and returns its number. The invoice row is locked by the caller. */
async function savePlan(tx: Db, row: { invoice: number; buyer: number; paid: number; total: number }, by: "buyer" | "owner", dates: string[], amounts: string[], now: Date, actor: string) {
  const schedule = splitBalance(row.total, dates, amounts, istDate(now));
  const plan = (await tx.query<{ id: number }>(
    `insert into installment_plans(invoice_id,buyer_id,base_paid,total_paise,schedule,requested_at,proposed_by)
     values ($1,$2,$3,$4,$5,$6,$7) on conflict do nothing returning id::int`,
    [row.invoice, row.buyer, row.paid, row.total, JSON.stringify(schedule), now, by],
  )).rows[0];
  if (!plan) throw new RuleError("This invoice already has a request or an approved plan.");
  await appendAudit(tx, {
    actor, action: by === "buyer" ? "plan.requested" : "plan.offered", entityType: "installment_plan", entityId: plan.id, payload: { invoice: row.invoice, schedule }, at: now,
  });
  return plan;
}
const openBill = `select i.id::int invoice, b.id::int buyer, (i.amount_paid*100)::float8 paid, ((i.amount-i.amount_paid)*100)::float8 total
  from invoices i join buyers b on b.id=i.buyer_id where i.status in ('open','part_paid')`;
type OpenBillRow = { invoice: number; buyer: number; paid: number; total: number };

export async function proposePlan(db: Db, token: string, invoice: number, dates: string[], amounts: string[], now: Date) {
  return db.transaction(async (tx) => {
    const row = (await tx.query<OpenBillRow>(openBill + " and b.pay_token=$1 and i.id=$2 for update of i", [token, invoice])).rows[0];
    if (!row) throw new RuleError("Choose an open invoice without a payment promise.");
    return savePlan(tx, row, "buyer", dates, amounts, now, "buyer:" + row.buyer);
  });
}

/** M83: the business adds a plan. It starts when the buyer accepts it on their page, or at once when both already agreed. */
export async function offerPlan(db: Db, seller: number, input: { invoice: number; dates: string[]; amounts: string[]; agreed: boolean }, now: Date, actor: string) {
  return db.transaction(async (tx) => {
    const row = (await tx.query<OpenBillRow>(openBill + " and i.seller_id=$1 and i.id=$2 for update of i", [seller, input.invoice])).rows[0];
    if (!row) throw new RuleError("Choose an open invoice without a payment promise.");
    const { id } = await savePlan(tx, row, "owner", input.dates, input.amounts, now, actor);
    if (input.agreed) await decide(tx, seller, id, "owner", true, "", now, actor, "owner");
    return { id };
  });
}

/** Unpaid bills that can get a plan now, longest overdue first. */
export async function billsForPlan(db: Db, seller: number, q: string, id?: number) {
  return (await db.query<{ id: number; bill: string; buyer: string; code: string; due: string; paise: number }>(
    `select i.id::int, i.invoice_number bill, b.name buyer, b.buyer_code code, i.due_date::text due, ((i.amount-i.amount_paid)*100)::float8 paise
       from invoices i join buyers b on b.id=i.buyer_id
      where i.seller_id=$1 and i.status in ('open','part_paid') and i.amount-i.amount_paid >= 2
        and not exists (select 1 from installment_plans p where p.invoice_id=i.id and p.status in ('pending','active'))
        and ($2='' or position(lower($2) in lower(concat_ws(' ', b.name, b.buyer_code, i.invoice_number))) > 0)
        and ($3::bigint is null or i.id=$3)
      order by i.due_date, i.id limit 20`, [seller, q, id ?? null])).rows;
}

const view = `select i.status as state,i.buyer_id::int as current_buyer,p.promise_id::int promise,p.id::int,i.id::int invoice,p.buyer_id::int buyer,b.name,i.invoice_number bill,p.status,p.note,
 p.total_paise::float8 total,p.base_paid::float8 base,(i.amount_paid*100)::float8 paid,(i.amount*100)::float8 amount,
 p.schedule,p.missed_on::text missed,b.buyer_code code,p.proposed_by "proposedBy",p.answered_by "answeredBy",
 (p.requested_at at time zone 'Asia/Kolkata')::date::text "requestedOn",(p.reviewed_at at time zone 'Asia/Kolkata')::date::text "answeredOn" from installment_plans p join invoices i on i.id=p.invoice_id
 join buyers b on b.id=p.buyer_id where i.seller_id=$1`;

export function remainingSchedule(steps: Step[], creditedPaise: number) {
  let credit = Math.max(0, creditedPaise);
  return steps.map(step => {
    const remaining = Math.max(0, step.paise - credit);
    credit = Math.max(0, credit - step.paise);
    return { ...step, remaining };
  });
}

export async function listPlans(db: Db, seller: number, buyer?: number) {
  const plans = (
    await db.query<Plan>(
      view +
        (buyer === undefined ? "" : " and p.buyer_id=$2 and i.buyer_id=$2") +
        " order by (p.status='pending') desc,(p.status='active') desc,p.id desc",
      buyer === undefined ? [seller] : [seller, buyer],
    )
  ).rows;
  return plans.map((p) => {
    const schedule = remainingSchedule(p.schedule, p.paid - p.base);
    return { ...p, schedule };
  });
}

/** The answer to a waiting plan. `proposedBy` says whose plan it must be, so nobody can answer their own offer by mistake. */
async function decide(
  tx: Db, seller: number, id: number, proposedBy: "buyer" | "owner", approve: boolean, note: string, now: Date, actor: string, answeredBy: "buyer" | "owner",
) {
  const plan = (
    await tx.query<Plan & { state: string; current_buyer: number }>(
      view + " and p.id=$2 and p.status='pending' and p.proposed_by=$3 for update of i,p",
      [seller, id, proposedBy],
    )
  ).rows[0];
  if (!plan) throw new RuleError("This request is unavailable or already reviewed.");
  let promise = null;
  if (approve) {
    if (
      !["open", "part_paid"].includes(plan.state) ||
      plan.current_buyer !== plan.buyer ||
      plan.paid !== plan.base ||
      plan.amount - plan.paid !== plan.total ||
      plan.schedule[0]!.date < istDate(now)
    )
      throw new RuleError("The balance, buyer or dates changed. Decline and request a new schedule.");
    const last = plan.schedule.at(-1)!.date;
    promise = (
      await tx.query<{ id: number }>(
        `insert into invoice_promises(seller_id,buyer_id,invoice_id,promised_on,made_at)
   values ($1,$2,$3,$4,$5) returning id::int`,
        [seller, plan.buyer, plan.invoice, last, now],
      )
    ).rows[0]!.id;
    await tx.query("update invoices set status='promise_to_pay',expected_pay_date=$2,updated_at=now() where id=$1", [
      plan.invoice,
      last,
    ]);
  }
  const status = approve ? "active" : "declined";
  await tx.query("update installment_plans set status=$2,note=$3,reviewed_at=$4,promise_id=$5,answered_by=$6 where id=$1", [
    id,
    status,
    note,
    now,
    promise,
    answeredBy,
  ]);
  await appendAudit(tx, {
    actor,
    action: answeredBy === "buyer" ? (approve ? "plan.accepted" : "plan.refused") : approve ? "plan.approved" : "plan.declined",
    entityType: "installment_plan",
    entityId: id,
    payload: { note, promise },
    at: now,
  });
}

export const reviewPlan = (db: Db, seller: number, id: number, approve: boolean, note: string, now: Date, actor = "owner:" + seller) =>
  db.transaction((tx) => decide(tx, seller, id, "buyer", approve, note, now, actor, "owner"));

/** The buyer's answer to a plan the business offered, through their own link. */
export async function answerPlan(db: Db, token: string, id: number, accept: boolean, now: Date) {
  return db.transaction(async (tx) => {
    const own = (await tx.query<{ seller: number; buyer: number }>(
      `select i.seller_id::int seller, b.id::int buyer from installment_plans p join invoices i on i.id=p.invoice_id
         join buyers b on b.id=p.buyer_id where b.pay_token=$1 and p.id=$2 and i.buyer_id=b.id`, [token, id])).rows[0];
    if (!own) throw new RuleError("This request is unavailable or already reviewed.");
    await decide(tx, own.seller, id, "owner", accept, "", now, "buyer:" + own.buyer, "buyer");
  });
}

/** Ends a promise behind a plan. The bill is open again, so its reminders continue. */
async function release(tx: Db, p: { promise: number | null; invoice: number }) {
  if (!p.promise) return;
  await tx.query("update invoice_promises set status='cancelled',decided_at=now() where id=$1", [p.promise]);
  await tx.query(
    `update invoices set status=case when amount_paid>0 then 'part_paid'::invoice_status else 'open'::invoice_status end
      where id=$1 and status='promise_to_pay'`, [p.invoice]);
}

/** The business stops its own waiting offer or a running plan. Payments already made stay. */
export async function cancelPlan(db: Db, seller: number, id: number, now: Date, actor: string) {
  return db.transaction(async (tx) => {
    const p = (await tx.query<Plan & { promise: number | null }>(
      view + " and p.id=$2 and (p.status='active' or (p.status='pending' and p.proposed_by='owner')) for update of i,p", [seller, id])).rows[0];
    if (!p) throw new RuleError("Only a running plan or your own waiting offer can be cancelled.");
    await release(tx, p);
    await tx.query("update installment_plans set status='cancelled' where id=$1", [id]);
    await appendAudit(tx, { actor, action: "plan.cancelled", entityType: "installment_plan", entityId: id, payload: {}, at: now });
  });
}

export type StepState = /** Money received. */ "paid" | /** The date passed and money is missing. */ "late" | /** Still to come. */ "next" | /** The plan is not running. */ "off";
export const stepState = (status: string, step: { date: string; remaining: number }, today: string): StepState =>
  ["pending", "declined", "cancelled"].includes(status) ? "off" : step.remaining <= 0 ? "paid" : step.date < today ? "late" : "next";

/**
 * Every payment date of every plan, for the calendar: paid, late, coming, and asked for but not agreed yet.
 * A bill shows its newest plan only, so an ended plan does not stand next to the one that replaced it.
 */
export async function planDates(db: Db, seller: number, today: string, from: string, to: string) {
  const newest = new Map<number, Awaited<ReturnType<typeof listPlans>>[number]>();
  for (const p of await listPlans(db, seller)) if (!["declined", "cancelled"].includes(p.status) && p.id > (newest.get(p.invoice)?.id ?? 0)) newest.set(p.invoice, p);
  return [...newest.values()].flatMap((p) => p.schedule.flatMap((s, k) => s.date < from || s.date > to ? [] : [{
    plan: p.id, step: k + 1, of: p.schedule.length, date: s.date, paise: s.paise, remaining: s.remaining, state: stepState(p.status, s, today), buyerName: p.name, bill: p.bill,
  }]));
}
export type PlanDate = Awaited<ReturnType<typeof planDates>>[number];

// Run before M16 settlement. Move a broken promise to the first missed milestone so that
// scoring, contact holds and the existing one-task-per-miss flow all use that date.
export async function reconcilePlans(tx: Db, seller: number, today: string) {
  const plans = (
    await tx.query<Plan & { state: string; current_buyer: number; promise: number }>(
      view + " and p.status in ('pending','active') order by i.id for update of i,p",
      [seller],
    )
  ).rows;
  for (const p of plans) {
    let status: string | undefined, missed: string | undefined;
    if (p.buyer !== p.current_buyer || p.amount !== p.total + p.base || ["disputed", "written_off"].includes(p.state))
      status = "cancelled";
    else if (p.status === "pending") {
      if (p.paid !== p.base || p.schedule[0]!.date < today) status = "cancelled";
    } else {
      let target = p.base;
      for (const step of p.schedule) {
        if (step.date >= today) break;
        target += step.paise;
        // A late gateway payment must not hide a miss between scheduler runs.
        const later = (
          await tx.query<{ n: number }>(
            `select coalesce(sum(amount)*100,0)::float8 n from invoice_payments
         where invoice_id=$1 and paid_on>$2`,
            [p.invoice, step.date],
          )
        ).rows[0]!.n;
        if (p.paid - later < target) {
          status = "missed";
          missed = step.date;
          break;
        }
      }
      if (!status && p.state === "paid") status = "completed";
    }
    if (!status) continue;
    if (missed) await tx.query("update invoice_promises set promised_on=$2 where id=$1", [p.promise, missed]);
    if (status === "cancelled") await release(tx, p);
    await tx.query("update installment_plans set status=$2,missed_on=$3 where id=$1", [p.id, status, missed ?? null]);
    await appendAudit(tx, {
      actor: "system:plans",
      action: "plan." + status,
      entityType: "installment_plan",
      entityId: p.id,
      payload: { missed, today },
    });
  }
}
