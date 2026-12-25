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
};

export function splitBalance(total: number, dates: string[], amounts: string[], today: string): Step[] {
  if (dates.length < 2 || dates.length > 4 || amounts.length !== dates.length)
    throw new RuleError("Choose two to four installments.");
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

export async function proposePlan(
  db: Db,
  token: string,
  invoice: number,
  dates: string[],
  amounts: string[],
  now: Date,
) {
  return db.transaction(async (tx) => {
    const row = (
      await tx.query<{ buyer: number; paid: number; total: number }>(
        `select b.id::int buyer,
    (i.amount_paid*100)::float8 paid, ((i.amount-i.amount_paid)*100)::float8 total
    from invoices i join buyers b on b.id=i.buyer_id where b.pay_token=$1 and i.id=$2
    and i.status in ('open','part_paid') for update of i`,
        [token, invoice],
      )
    ).rows[0];
    if (!row) throw new RuleError("Choose an open invoice without a payment promise.");
    const schedule = splitBalance(row.total, dates, amounts, istDate(now));
    const plan = (
      await tx.query<{ id: number }>(
        `insert into installment_plans(invoice_id,buyer_id,base_paid,total_paise,schedule,requested_at)
    values ($1,$2,$3,$4,$5,$6) on conflict do nothing returning id::int`,
        [invoice, row.buyer, row.paid, row.total, JSON.stringify(schedule), now],
      )
    ).rows[0];
    if (!plan) throw new RuleError("This invoice already has a request or an approved plan.");
    await appendAudit(tx, {
      actor: "buyer:" + row.buyer,
      action: "plan.requested",
      entityType: "installment_plan",
      entityId: plan.id,
      payload: { invoice, schedule },
      at: now,
    });
    return plan;
  });
}

const view = `select i.status as state,i.buyer_id::int as current_buyer,p.promise_id::int promise,p.id::int,i.id::int invoice,p.buyer_id::int buyer,b.name,i.invoice_number bill,p.status,p.note,
 p.total_paise::float8 total,p.base_paid::float8 base,(i.amount_paid*100)::float8 paid,(i.amount*100)::float8 amount,
 p.schedule,p.missed_on::text missed from installment_plans p join invoices i on i.id=p.invoice_id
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

export async function reviewPlan(db: Db, seller: number, id: number, approve: boolean, note: string, now: Date, actor = "owner:" + seller) {
  return db.transaction(async (tx) => {
    const plan = (
      await tx.query<Plan & { state: string; current_buyer: number }>(
        view + " and p.id=$2 and p.status='pending' for update of i,p",
        [seller, id],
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
    await tx.query("update installment_plans set status=$2,note=$3,reviewed_at=$4,promise_id=$5 where id=$1", [
      id,
      status,
      note,
      now,
      promise,
    ]);
    await appendAudit(tx, {
      actor,
      action: approve ? "plan.approved" : "plan.declined",
      entityType: "installment_plan",
      entityId: id,
      payload: { note, promise },
      at: now,
    });
  });
}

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
    if (status === "cancelled" && p.promise) {
      await tx.query("update invoice_promises set status='cancelled',decided_at=now() where id=$1", [p.promise]);
      await tx.query(
        `update invoices set status=case when amount_paid>0 then 'part_paid'::invoice_status else 'open'::invoice_status end
       where id=$1 and status='promise_to_pay'`,
        [p.invoice],
      );
    }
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
