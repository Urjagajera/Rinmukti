/**
 * M16: promises to pay. A buyer who cannot pay today picks a date on the payment page.
 *
 * - While a promise is active, reminders and owner tasks for that invoice wait (see reminders.ts).
 * - Paid in full by the date: kept. Not paid: broken; it counts in the late-payment score and the
 *   owner gets one task per buyer to call.
 * - The invoice's due date, interest and legal terms never change.
 */
import { addDays, istDate } from "@rinmukti/core";
import { reconcilePlans } from "./installments";
import { appendAudit } from "./audit";
import type { Db } from "./client";
import { RuleError } from "./errors";
import { loadSellerSettings } from "./loadSettings";

/** Invoices a buyer may give a date for. */
const PROMISABLE = ["open", "part_paid", "promise_to_pay"];

export interface PromiseResult {
  promisedOn: string;
  invoiceIds: number[];
  /** Chosen, but left out: not due until after the chosen date, so there is nothing to promise. */
  notYetDue: number;
}

export async function makePromise(
  db: Db,
  payToken: string,
  invoiceIds: number[],
  promisedOn: string,
  now = new Date(),
): Promise<PromiseResult> {
  return db.transaction(tx => makePromiseInTransaction(tx, payToken, invoiceIds, promisedOn, now));
}

/** A chat confirmation and its promise must commit together. */
export async function makePromiseInTransaction(
  tx: Db, payToken: string, invoiceIds: number[], promisedOn: string, now: Date,
): Promise<PromiseResult> {
  const today = istDate(now);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(promisedOn) || Number.isNaN(Date.parse(`${promisedOn}T00:00:00Z`))) {
    throw new RuleError("Choose a date.");
  }
  const ids = [...new Set(invoiceIds)];
  if (ids.length === 0) throw new RuleError("Choose at least one invoice for this date.");

  const b = (await tx.query<{ id: number; seller_id: number }>("select id, seller_id from buyers where pay_token = $1 for update", [payToken])).rows[0];
  if (!b) throw new RuleError("This payment page was not found.");
  const { maxDaysAhead, maxPerInvoice } = (await loadSellerSettings(tx, Number(b.seller_id))).collections.promise;
  if (promisedOn < today || promisedOn > addDays(today, maxDaysAhead)) {
    throw new RuleError(`Choose a date within the next ${maxDaysAhead} days.`);
  }

  const rows = (await tx.query<{ id: number; due_date: string; status: string; made: number }>(
    `select i.id, i.due_date::text, i.status::text as status,
            (select count(*)::int from invoice_promises p where p.invoice_id = i.id) as made
       from invoices i where i.buyer_id = $1 and i.id = any($2::bigint[]) for update of i`,
    [b.id, ids],
  )).rows;
  if (rows.length !== ids.length || rows.some((r) => !PROMISABLE.includes(r.status))) {
    throw new RuleError("One of these invoices is already paid or under review.");
  }
  if ((await tx.query(
    "select 1 from installment_plans where invoice_id = any($1::bigint[]) and status in ('pending', 'active')",
    [ids],
  )).rows.length)
    throw new RuleError("This invoice already has an installment request or plan.");
  const due = rows.filter((r) => r.due_date <= promisedOn);
  if (due.length === 0) throw new RuleError("These invoices are not due until after that date.");
  if (due.some((r) => Number(r.made) >= maxPerInvoice)) {
    throw new RuleError("You have already chosen a date for one of these invoices. Please contact the seller directly.");
  }

  const chosen = due.map((r) => Number(r.id)).sort((x, y) => x - y);
  await tx.query("update invoice_promises set status = 'replaced', decided_at = $2 where status = 'active' and invoice_id = any($1::bigint[])", [chosen, now]);
  await tx.query(
    `insert into invoice_promises (seller_id, buyer_id, invoice_id, promised_on, made_at)
     select $1, $2, x, $4, $5 from unnest($3::bigint[]) x`,
    [b.seller_id, b.id, chosen, promisedOn, now],
  );
  // Expected on the promised date; for a buyer who has missed one before, not earlier than their record suggests.
  await tx.query(
    `update invoices i set status = 'promise_to_pay', updated_at = now(),
       expected_pay_date = case when exists (select 1 from invoice_promises p where p.buyer_id = i.buyer_id and p.status = 'broken')
         then greatest(i.expected_pay_date, $2::date) else $2::date end
     where i.id = any($1::bigint[])`,
    [chosen, promisedOn],
  );
  await appendAudit(tx, {
    actor: `buyer:${b.id}`,
    action: "promise.made",
    entityType: "buyer",
    entityId: Number(b.id),
    payload: { promisedOn, invoiceIds: chosen },
    at: now,
  });
  return { promisedOn, invoiceIds: chosen, notYetDue: rows.length - due.length };
}

/**
 * Closes promises whose outcome is known on `asOf`. Runs inside the caller's transaction before every
 * scoring run and after every confirmed payment, so a missed date is noticed on the next run.
 */
export async function settlePromises(tx: Db, sellerId: number, asOf: string): Promise<{ kept: number; broken: number }> {
  const { kept, broken } = await settleCommitments(tx, sellerId, asOf);
  return { kept, broken };
}

/** Track new tasks separately. Several missed bills can result in a single call. */
export async function settleCommitments(tx: Db, sellerId: number, asOf: string, at = new Date()) {
  await reconcilePlans(tx, sellerId, asOf);
  const rows = (await tx.query<{
    id: number; invoice_id: number; buyer_id: number; promised_on: string; status: string; paid_on: string | null; due_date: string;
  }>(
    `select p.id, p.invoice_id, p.buyer_id, p.promised_on::text, i.status::text as status, i.paid_on::text, i.due_date::text
       from invoice_promises p join invoices i on i.id = p.invoice_id
      where p.seller_id = $1 and p.status = 'active'
        and (i.status in ('paid', 'written_off', 'disputed') or p.promised_on < $2::date)
      order by i.due_date, i.id for update of p, i`,
    [sellerId, asOf],
  )).rows;

  const missed = new Map<string, typeof rows>(); // buyer + date -> unpaid invoices
  const result = { kept: 0, broken: 0, ownerTasks: 0 };
  for (const r of rows) {
    const outcome =
      r.status === "written_off" || r.status === "disputed" ? "cancelled"
      : r.status === "paid" && r.paid_on !== null && r.paid_on <= r.promised_on ? "kept"
      : "broken";
    await tx.query("update invoice_promises set status = $2, decided_at = $3 where id = $1", [r.id, outcome, at]);
    if (outcome !== "cancelled") {
      result[outcome]++;
      await appendAudit(tx, {
        actor: "system:promises",
        action: `promise.${outcome}`,
        entityType: "invoice",
        entityId: Number(r.invoice_id),
        payload: { promiseId: Number(r.id), promisedOn: r.promised_on },
        at,
      });
    }
    if (outcome === "broken" && r.status !== "paid") {
      await tx.query(
        `update invoices set status = case when amount_paid > 0 then 'part_paid'::invoice_status else 'open'::invoice_status end,
           updated_at = now() where id = $1 and status = 'promise_to_pay'`,
        [r.invoice_id],
      );
      const key = `${r.buyer_id}:${r.promised_on}`;
      missed.set(key, [...(missed.get(key) ?? []), r]);
    }
  }

  // One call per buyer and missed date, not one per invoice; none if a task for them is already open.
  for (const list of missed.values()) {
    const oldest = list[0]!;
    const open = await tx.query(
      `select 1 from invoice_reminders where invoice_id = any($1::bigint[]) and status = 'owner_action' and owner_done_at is null limit 1`,
      [list.map((r) => r.invoice_id)],
    );
    if (open.rows.length) continue;
    await tx.query(
      `insert into invoice_reminders (invoice_id, offset_days, tone, planned_for, status, decided_at)
       values ($1, $2::date - $3::date + 1, 'ESCALATE', $2::date + 1, 'owner_action', $4)
       on conflict (invoice_id, tone, offset_days) do update
         set status = 'owner_action', planned_for = excluded.planned_for, decided_at = excluded.decided_at, owner_done_at = null`,
      [oldest.invoice_id, oldest.promised_on, oldest.due_date, at],
    );
    result.ownerTasks++;
  }
  return result;
}
