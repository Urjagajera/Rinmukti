/** M57: one history for reminders and calls, whoever or whatever started them, and planning a failed one again. */
import { addDays, callState, DELIVERY_GROUPS, describeDelivery, istDate, type DeliveryBlocker, type DeliveryGroup, type DeliveryKind } from "@rinmukti/core";
import { appendAudit } from "./audit";
import type { Db } from "./client";
import { contactAdvice, type ContactAdvice } from "./contactAdvice";
import { NotFoundError, RuleError } from "./errors";

const HISTORY_DAYS = 90;
const AHEAD_DAYS = 14;
const SHOWN = 60;
/** After this many failures for the same bills, a person should call instead. */
const MAX_FAILURES = 3;

/**
 * A message may be planned again only when it certainly did not arrive, once, and only if nothing newer went out for its bills.
 * Sending is left to the next run, which checks payment, disputes, opt-outs, hours and limits again.
 */
const RETRYABLE = `m.retried_at is null and b.opted_out_at is null
  and ((m.delivery = 'failed' and not m.maybe_sent)
    or (m.delivery = 'bounced' and (m.delivery_note = 'temporary' or lower(b.email) is distinct from lower(m.recipient))))
  and exists (select 1 from invoice_reminders r join invoices i on i.id = r.invoice_id
               where r.message_id = m.id and r.status = 'sent' and i.status not in ('paid', 'written_off'))
  and not exists (select 1 from reminder_messages n where n.buyer_id = m.buyer_id and n.id > m.id and n.invoice_ids && m.invoice_ids and n.delivery <> 'cancelled')
  and (select count(*) from reminder_messages n where n.buyer_id = m.buyer_id and n.invoice_ids && m.invoice_ids and n.delivery in ('failed', 'bounced')) < ${MAX_FAILURES}`;

export interface DeliveryRow {
  kind: DeliveryKind;
  id: number;
  at: string;
  buyerCode: string;
  buyerName: string;
  channel: string;
  tone: string | null;
  language: string | null;
  bills: string[];
  state: string;
  note: string | null;
  nextAt: string | null;
  blocker: DeliveryBlocker;
  retried: boolean;
  canRetry: boolean;
  body: string | null;
  /** M79: only on planned reminders, before they go out. */
  advice: ContactAdvice | null;
  events: Array<{ at: string; state: string; note: string | null; nextAt: string | null }>;
}
interface Light { kind: DeliveryKind; id: number; at: Date; state: string; reason: string | null }

const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);

export async function listDeliveries(db: Db, sellerId: number, now: Date, filter: { q?: string; group?: DeliveryGroup } = {}) {
  const today = istDate(now);
  const q = filter.q?.trim().toLowerCase() ?? "";
  // Every row in the period, without its text, so the counts are complete. A buyer's planned bills for one day go out as one message.
  const light = (await db.query<Light>(
    `with found as (select id, name from buyers where seller_id = $1 and ($2 = '' or strpos(lower(name), $2) > 0 or lower(buyer_code) = $2))
     select 'message' as kind, m.id::int, m.sent_at as at, m.delivery as state, null as reason
       from reminder_messages m join found f on f.id = m.buyer_id where m.seller_id = $1 and m.sent_at > $3
     union all
     select 'call', v.id::int, coalesce(v.attempted_at, v.scheduled_at), v.state, v.reason
       from voice_calls v join invoices i on i.id = v.invoice_id join found f on f.id = i.buyer_id
      where i.seller_id = $1 and coalesce(v.attempted_at, v.scheduled_at) > $3
     union all
     select 'planned', min(r.id)::int, r.planned_for::timestamp at time zone 'Asia/Kolkata', 'planned', null
       from invoice_reminders r join invoices i on i.id = r.invoice_id join found f on f.id = i.buyer_id
      where i.seller_id = $1 and r.status = 'planned' and r.tone <> 'ESCALATE' and r.planned_for <= $4 and i.status not in ('paid', 'written_off')
      group by i.buyer_id, r.planned_for`,
    [sellerId, q, new Date(now.getTime() - HISTORY_DAYS * 86_400_000), addDays(today, AHEAD_DAYS)],
  )).rows.map((r) => ({ ...r, group: describeDelivery({ kind: r.kind, state: callState(r.state, r.reason) }).group }));

  const counts = Object.fromEntries(DELIVERY_GROUPS.map((g) => [g, light.filter((r) => r.group === g).length])) as Record<DeliveryGroup, number>;
  // Planned ones soonest first; everything else newest first.
  const shown = light.filter((r) => (filter.group ? r.group === filter.group : r.kind !== "planned"))
    .sort((a, b) => (filter.group === "scheduled" ? 1 : -1) * (+new Date(a.at) - +new Date(b.at) || a.id - b.id));
  const page = shown.slice(0, SHOWN);
  const ids = (kind: DeliveryKind) => page.filter((r) => r.kind === kind).map((r) => r.id);

  type Full = Omit<DeliveryRow, "at" | "nextAt" | "blocker" | "events" | "advice"> & {
    at: Date; nextAt: Date | null; reason: string | null; openedAt: Date | null;
    settled: boolean; disputed: boolean; promised: boolean; stopped: boolean;
    events: Array<{ at: string; state: string; note: string | null; nextAt: string | null }>;
  };
  const about = (bills: string) => `
      (select array_agg(i.invoice_number order by i.id) from invoices i where i.id = any(${bills})) as bills,
      not exists (select 1 from invoices i where i.id = any(${bills}) and i.status not in ('paid', 'written_off')) as settled,
      exists (select 1 from invoice_disputes d where d.invoice_id = any(${bills}) and d.resolved_at is null) as disputed,
      exists (select 1 from invoice_promises p where p.invoice_id = any(${bills}) and p.status = 'active' and p.promised_on >= $3::date) as promised`;
  const history = (column: string) => `coalesce((select json_agg(json_build_object('at', e.at, 'state', e.state, 'note', e.note, 'nextAt', e.next_at) order by e.id)
      from delivery_events e where e.${column}), '[]'::json) as events`;
  const rows = [
    ...(await db.query<Full>(
      `select 'message' as kind, m.id::int, m.sent_at as at, b.buyer_code as "buyerCode", b.name as "buyerName", m.channel, m.tone, m.language, m.body,
              m.delivery as state, null as reason, m.delivery_note as note, m.next_attempt_at as "nextAt", m.link_opened_at as "openedAt",
              m.retried_at is not null as retried, (${RETRYABLE}) as "canRetry", b.opted_out_at is not null as stopped, ${about("m.invoice_ids")}, ${history("message_id = m.id")}
         from reminder_messages m join buyers b on b.id = m.buyer_id where m.seller_id = $1 and m.id = any($2::bigint[])`, [sellerId, ids("message"), today])).rows,
    ...(await db.query<Full>(
      `select 'call' as kind, v.id::int, coalesce(v.attempted_at, v.scheduled_at) as at, b.buyer_code as "buyerCode", b.name as "buyerName", 'CALL' as channel, null as tone,
              v.language, null as body, v.state, v.reason, null as note, case when v.state = 'scheduled' then v.scheduled_at end as "nextAt", null as "openedAt",
              false as retried, false as "canRetry", b.opted_out_at is not null or b.voice_stopped as stopped, ${about("array[v.invoice_id]")}, ${history("call_id = v.id")}
         from voice_calls v join invoices x on x.id = v.invoice_id join buyers b on b.id = x.buyer_id where x.seller_id = $1 and v.id = any($2::bigint[])`, [sellerId, ids("call"), today])).rows,
    ...(await db.query<Full>(
      `select 'planned' as kind, g.id::int, g.day::timestamp at time zone 'Asia/Kolkata' as at, b.buyer_code as "buyerCode", b.name as "buyerName", 'PLANNED' as channel, null as tone,
              null as language, null as body, 'planned' as state, null as reason,
              case when b.phone is null and b.email is null then 'no phone number or email for this buyer'
                   when g.day <= $3::date then (select c ->> 'detail' from jsonb_array_elements(g.checks) c where not (c ->> 'passed')::boolean limit 1) end as note,
              null as "nextAt", null as "openedAt", false as retried, false as "canRetry", b.opted_out_at is not null as stopped, ${about("g.bills")}, '[]'::json as events
         from (select min(r.id) as id, i.buyer_id, r.planned_for as day, array_agg(distinct i.id) as bills, (array_agg(r.last_checks::jsonb) filter (where r.last_checks is not null))[1] as checks
                 from invoice_reminders r join invoices i on i.id = r.invoice_id
                where i.seller_id = $1 and r.status = 'planned' and r.tone <> 'ESCALATE' and i.status not in ('paid', 'written_off')
                group by i.buyer_id, r.planned_for) g
         join buyers b on b.id = g.buyer_id where g.id = any($2::bigint[])`, [sellerId, ids("planned"), today])).rows,
  ];
  const byKey = new Map(rows.map((r) => [r.kind + r.id, r]));
  const advice = await contactAdvice(db, sellerId, now, [...new Set(rows.filter((r) => r.kind === "planned").map((r) => r.buyerCode))]);
  const items = page.flatMap((p): DeliveryRow[] => {
    const r = byKey.get(p.kind + p.id);
    if (!r) return []; // changed between the two reads
    const { settled, disputed, promised, stopped, reason, openedAt, ...row } = r;
    const events = r.events.map((e) => ({ ...e, at: iso(e.at)!, nextAt: iso(e.nextAt) }));
    if (openedAt) events.push({ at: iso(openedAt)!, state: "opened", note: null, nextAt: null });
    return [{
      ...row, at: iso(r.at)!, nextAt: iso(r.nextAt), bills: r.bills ?? [], state: callState(r.state, reason), events,
      advice: r.kind === "planned" ? advice.get(r.buyerCode) ?? null : null,
      blocker: settled ? "paid" : stopped ? "opted_out" : disputed ? "disputed" : promised ? "promised" : null,
    }];
  });

  // Real emails only. A simulated message is never evidence of a delivery.
  const emails = (await db.query<{ sent: number; delivered: number; unknown: number }>(
    `select count(*)::int as sent, count(*) filter (where delivery = 'delivered')::int as delivered, count(*) filter (where delivery = 'unknown')::int as unknown
       from reminder_messages where seller_id = $1 and sent_at > $2 and delivery not in ('simulated', 'cancelled')`,
    [sellerId, new Date(now.getTime() - 30 * 86_400_000)])).rows[0]!;
  return { items, counts, more: shown.length - page.length, emails30Days: emails };
}

/** Puts the bills of a message that certainly failed back in the plan. Two presses at once plan it once. */
export async function retryDelivery(db: Db, sellerId: number, messageId: number, actor: string, at: Date) {
  await db.transaction(async (tx) => {
    // The buyer first, then the message, as when sending.
    const m = (await tx.query<{ buyer: number }>("select buyer_id::int as buyer from reminder_messages where id = $1 and seller_id = $2", [messageId, sellerId])).rows[0];
    if (!m) throw new NotFoundError("No such reminder");
    await tx.query("select 1 from buyers where id = $1 for update", [m.buyer]);
    const ok = await tx.query(`select 1 from reminder_messages m join buyers b on b.id = m.buyer_id where m.id = $1 and ${RETRYABLE} for update of m`, [messageId]);
    if (!ok.rows.length) throw new RuleError("This reminder cannot be sent again: it may have arrived, a newer one went out, the bills are paid, or it already failed several times. Call the buyer instead.");
    await tx.query("update reminder_messages set retried_at = $2 where id = $1", [messageId, at]);
    await tx.query(
      `update invoice_reminders r set status = 'planned', message_id = null, decided_at = null, last_checks = null
         from invoices i where i.id = r.invoice_id and r.message_id = $1 and r.status = 'sent' and i.status not in ('paid', 'written_off')`, [messageId]);
    await appendAudit(tx, { actor, action: "reminder.retry", entityType: "buyer", entityId: m.buyer, payload: { messageId }, at });
  });
}
