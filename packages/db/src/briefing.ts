import { addDays, compareCash, istDate } from "@rinmukti/core";
import { appendAudit } from "./audit";
import { readCashView } from "./cash";
import type { Db } from "./client";
import { buyerCredit } from "./credit";
import { NotFoundError, RuleError } from "./errors";
import { getOwnerOverview } from "./owner";
import { refreshCollections } from "./invoices";
import { getOwnerTasks } from "./reminders";

export const briefingClock = /^([01]\d|2[0-3]):[0-5]\d$/;
const localClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
type Schedule = { enabled: boolean; time: string };
type Origin = "manual" | "scheduled";

export async function setBriefingSchedule(db: Db, seller: number, schedule: Schedule, at: Date, actor = "owner:" + seller) {
  if (!briefingClock.test(schedule.time)) throw new RuleError("Choose a daily time in HH:MM format.");
  return db.transaction(async (tx) => {
    const updated = await tx.query(
      "update sellers set briefing_enabled=$2, briefing_time=$3 where id=$1 and owner_pin_hash is not null returning id",
      [seller, schedule.enabled, schedule.time],
    );
    if (!updated.rows.length) throw new NotFoundError("Business unavailable.");
    await appendAudit(tx, {
      action: "briefing.schedule",
      entityType: "seller",
      entityId: seller,
      actor,
      payload: schedule,
      at,
    });
  });
}

// Build inside a repeatable-read transaction so a payment or task update cannot split the figures.
async function summarize(tx: Db, seller: number, day: string) {
  const o = await getOwnerOverview(tx, seller, day);
  const receipts = await tx.query<{ day: string; amount: string }>(
    `select p.paid_on::text as "day",sum(p.amount)::text amount
 from invoice_payments p join invoices i on i.id=p.invoice_id
 where i.seller_id=$1 and p.paid_on between $2::date-6 and $2::date group by p.paid_on`,
    [seller, day],
  );
  const byDate = new Map(receipts.rows.map((r) => [r.day, Number(r.amount)]));
  const week = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(day, i - 6);
    return { date, amount: byDate.get(date) ?? 0 };
  });
  const view = await readCashView(tx, seller, day);
  const forecast = view.comparison ? compareCash(view.comparison, 0, { kind: "all" }).expected : null;
  const warnings = (await buyerCredit(tx, seller, day)).filter((b) => b.warnings.length).length;
  const calls = await getOwnerTasks(tx, seller, true);
  const seen = new Set<string>();
  const priorities = [];
  for (const t of calls) {
    if (seen.has(t.buyerCode)) continue;
    seen.add(t.buyerCode);
    priorities.push({
      id: t.reminderId,
      buyer: t.buyerName,
      bill: t.invoiceNumber,
      amount: t.outstanding,
      due: t.dueDate,
      missed: t.missedPromise,
    });
    if (priorities.length === 3) break;
  }
  return {
    day,
    week,
    receivedToday: byDate.get(day) ?? 0,
    receivedYesterday: byDate.get(addDays(day, -1)) ?? 0,
    received30: o.received.last30Days,
    overdue: o.summary.overdue,
    outstanding: o.summary.outstanding,
    promises: o.promises,
    openTasks: o.openTasks,
    openDisputes: o.openDisputes,
    priorities,
    warnings,
    expected: o.summary.expectedSoon,
    expectedDays: o.summary.expectedWithinDays,
    cash: forecast
      ? {
          first: forecast.first ? { date: forecast.first.date, gap: forecast.first.gap } : null,
          end: forecast.end,
          stale: !!view.balance?.askAgain,
        }
      : null,
  };
}
export type DailySummary = Awaited<ReturnType<typeof summarize>>;
type Entry = { origin: Origin; generated: Date | string; summary: DailySummary };

export async function briefingDesk(db: Db, seller: number, at: Date) {
  return db.transaction(async (tx) => {
    await tx.exec("set transaction isolation level repeatable read, read only");
    const schedule = (
      await tx.query<Schedule>(
        "select briefing_enabled enabled,briefing_time as time from sellers where id=$1 and owner_pin_hash is not null",
        [seller],
      )
    ).rows[0];
    if (!schedule) throw new NotFoundError("Business unavailable.");
    const day = istDate(at);
    const history = (
      await tx.query<Entry>(
        `select origin,generated_at generated,summary from owner_briefings
 where seller_id=$1 order by business_day desc limit 14`,
        [seller],
      )
    ).rows;
    return {
      schedule,
      preview: await summarize(tx, seller, day),
      history,
      generatedToday: history.some((r) => r.summary.day === day),
      now: localClock.format(at),
    };
  });
}
export type BriefingDesk = Awaited<ReturnType<typeof briefingDesk>>;

// The stored snapshot IS the mock delivery. Failed transactions leave no separate send to repeat.
export async function generateBriefing(db: Db, seller: number, at: Date, origin: Origin) {
  const day = istDate(at);
  const write = () =>
    db.transaction(async (tx) => {
      await tx.exec("set transaction isolation level repeatable read");
      const settings = (
        await tx.query<Schedule>(
          `select briefing_enabled enabled,briefing_time as time from sellers
 where id=$1 and owner_pin_hash is not null for share`,
          [seller],
        )
      ).rows[0];
      if (!settings) throw new NotFoundError("Business unavailable.");
      if (origin === "scheduled" && (!settings.enabled || settings.time > localClock.format(at)))
        return "not-due" as const;
      if (
        (await tx.query("select 1 from owner_briefings where seller_id=$1 and business_day=$2", [seller, day])).rows
          .length
      )
        return "existing" as const;
      // The briefing may run before reminders, or with reminders disabled. Resolve
      // missed dates before freezing today's figures, without dispatching messages.
      await refreshCollections(tx, seller, day, at, "on-miss");
      const summary = await summarize(tx, seller, day);
      const insert = await tx.query(
        `insert into owner_briefings(seller_id,business_day,generated_at,origin,summary)
 values($1,$2,$3,$4,$5::jsonb) on conflict(seller_id,business_day) do nothing returning seller_id`,
        [seller, day, at, origin, JSON.stringify(summary)],
      );
      return insert.rows.length ? ("created" as const) : ("existing" as const);
    });
  try {
    return await write();
  } catch (err) {
    // PostgreSQL can report a serialization failure when two workers insert the same daily key.
    if ((err as { code?: string }).code === "40001") return write();
    throw err;
  }
}

export async function runScheduledBriefings(db: Db, at: Date, beforeSeller?: () => Promise<void>) {
  const due = await db.query<{ id: string }>(
    `select id from sellers s where owner_pin_hash is not null
 and briefing_enabled and briefing_time<=$1 and not exists
 (select 1 from owner_briefings b where b.seller_id=s.id and b.business_day=$2) order by id`,
    [localClock.format(at), istDate(at)],
  );
  let created = 0,
    failed = 0;
  for (const row of due.rows) {
    await beforeSeller?.();
    try {
      if ((await generateBriefing(db, Number(row.id), at, "scheduled")) === "created") created++;
    } catch {
      failed++;
    } // Isolate failures. The missing daily key stays eligible on the next tick.
  }
  return { created, failed };
}
