import { addDays, evaluateBuyerReminder } from "@rinmukti/core";
import type { Db } from "./client";
import { appendAudit } from "./audit";
import { RuleError } from "./errors";
import { loadSellerSettings } from "./loadSettings";

type Schedule = {
  invoice: number;
  language: "en" | "hi" | "gu";
  days: 2 | 3 | null;
  date?: string;
  time: string;
  consent: true;
};
type Finish = {
  id: number;
  outcome: "callback" | "stop" | "paid_claim" | "dispute" | "promise" | "human" | "no_answer" | "cancel";
  callback?: string;
};

export const eligibleForVoice = `i.status in ('open','part_paid') and i.amount > i.amount_paid
  and b.opted_out_at is null and not b.voice_stopped and b.phone is not null
  and not exists (select 1 from invoice_promises p where p.invoice_id=i.id and p.status='active')`;
const source = "invoices i join buyers b on b.id=i.buyer_id and b.seller_id=i.seller_id";
const calls = source + " join voice_calls v on v.invoice_id=i.id";

export async function voiceDesk(db: Db, seller: number) {
  const bills = await db.query(
    `select i.id::int, i.invoice_number as bill, b.name, i.due_date::text as due,
      b.preferred_language as lang from ${source} where i.seller_id=$1 and ${eligibleForVoice}
      and not exists (select 1 from voice_calls v where v.invoice_id=i.id and state in ('scheduled','simulated'))
      order by i.due_date desc,i.id`,
    [seller],
  );
  const history = await db.query(
    `select v.id::int, b.name, i.invoice_number as bill, v.language as lang,
    v.scheduled_at as scheduled, v.attempted_at as attempted, v.state, v.reason, v.outcome, v.callback_at as callback
    from ${calls} where i.seller_id=$1 order by (v.state in ('scheduled','simulated')) desc,v.id desc`,
    [seller],
  );
  return { bills: bills.rows, history: history.rows };
}

function future(local: string, now: Date) {
  const at = new Date(local + ":00+05:30");
  if (!Number.isFinite(+at) || +at <= +now || new Date(+at + 330 * 60000).toISOString().slice(0, 16) !== local)
    throw new RuleError("Choose a valid future time in India.");
  return at;
}

export async function scheduleVoice(db: Db, seller: number, input: Schedule, now: Date) {
  return db.transaction(async (tx) => {
    const bill = (
      await tx.query<{ due: string; phone: string }>(
        `select i.due_date::text as due,b.phone from ${source}
      where i.seller_id=$1 and i.id=$2 and ${eligibleForVoice} for update of b,i`,
        [seller, input.invoice],
      )
    ).rows[0];
    if (!bill || !input.consent) throw new RuleError("Bill unavailable or voice permission missing.");
    const date = input.days ? addDays(bill.due, -input.days) : input.date;
    const at = future(date + "T" + input.time, now);
    const row = (
      await tx.query<{ id: number }>(
        `insert into voice_calls(invoice_id,consent_phone,language,scheduled_at,created_at)
      values ($1,$2,$3,$4,$5) on conflict do nothing returning id::int`,
        [input.invoice, bill.phone, input.language, at, now],
      )
    ).rows[0];
    if (!row) throw new RuleError("This bill already has a pending call.");
    await appendAudit(tx, {
      actor: "owner:" + seller,
      action: "voice_scheduled",
      entityType: "voice_call",
      entityId: row.id,
      payload: input,
      at: now,
    });
    return row;
  });
}

// Recheck under the same buyer lock as messages. No network or audio side effects.
export async function dispatchVoice(db: Db, seller: number, now: Date) {
  const due = await db.query<{ id: number }>(
    `select v.id::int from ${calls} where i.seller_id=$1
    and v.state='scheduled' and v.scheduled_at <= $2 order by v.scheduled_at,v.id`,
    [seller, now],
  );
  if (!due.rows.length) return;
  const policy = (await loadSellerSettings(db, seller)).contact;
  for (const { id } of due.rows)
    await db.transaction(async (tx) => {
      const call = (
        await tx.query<{ ok: boolean; buyer: number }>(
          `select (${eligibleForVoice} and b.phone=v.consent_phone) as ok,
      b.id::int as buyer from ${calls} where i.seller_id=$1 and v.id=$2 and v.state='scheduled'
      and v.scheduled_at <= $3 for update of b,i,v`,
          [seller, id, now],
        )
      ).rows[0];
      if (!call) return;
      let state = "skipped",
        reason: string | null = "Bill or contact no longer eligible";
      let retry: Date | null = null;
      if (call.ok) {
        const recent = await tx.query<{ at: Date }>(
          `select sent_at as at from reminder_messages where buyer_id=$1 and sent_at>$2
        union all select attempted_at from voice_calls v join invoices i on i.id=v.invoice_id where i.buyer_id=$1 and attempted_at>$2`,
          [call.buyer, new Date(+now - 7 * 86400000)],
        );
        const gate = evaluateBuyerReminder(
          "VOICE",
          now,
          {
            optedOut: false,
            whatsappOptIn: false,
            hasEmail: false,
            recentSends: recent.rows.map((r) => new Date(r.at)),
          },
          policy,
        );
        retry = gate.nextAllowedAt;
        state = gate.allowed ? "simulated" : retry ? "scheduled" : "skipped";
        reason = gate.blockedBy.join(", ") || null;
      }
      await tx.query(
        `update voice_calls set state=$2, reason=$3, scheduled_at=coalesce($4,scheduled_at),
      attempted_at=$5 where id=$1`,
        [id, state, reason, retry, state === "simulated" ? now : null],
      );
      await appendAudit(tx, {
        actor: "scheduler",
        action: "voice_checked",
        entityType: "voice_call",
        entityId: id,
        payload: { state, reason, retry },
        at: now,
      });
    });
}

export async function finishVoice(db: Db, seller: number, input: Finish, now: Date) {
  return db.transaction(async (tx) => {
    const call = (
      await tx.query<{ buyer: number; invoice: number; phone: string; lang: string; ok: boolean }>(
        `select b.id::int as buyer,
      i.id::int as invoice,v.consent_phone as phone,v.language as lang,(${eligibleForVoice} and b.phone=v.consent_phone) as ok
      from ${calls} where i.seller_id=$1 and v.id=$2 and v.state=$3 for update of b,i,v`,
        [seller, input.id, input.outcome === "cancel" ? "scheduled" : "simulated"],
      )
    ).rows[0];
    if (!call) throw new RuleError("Call unavailable or already handled.");
    const callback = input.outcome === "callback" ? future(input.callback ?? "", now) : null;
    if (callback && !call.ok) throw new RuleError("Buyer or invoice no longer eligible for callbacks.");
    await tx.query("update voice_calls set state=$2,outcome=$3,callback_at=$4 where id=$1", [
      input.id,
      input.outcome === "cancel" ? "cancelled" : "closed",
      input.outcome,
      callback,
    ]);
    if (callback)
      await tx.query(
        `insert into voice_calls(invoice_id,consent_phone,language,scheduled_at,created_at)
      values ($1,$2,$3,$4,$5)`,
        [call.invoice, call.phone, call.lang, callback, now],
      );
    if (input.outcome === "stop") await tx.query("update buyers set voice_stopped=true where id=$1", [call.buyer]);
    await appendAudit(tx, {
      actor: "owner:" + seller,
      action: "voice_outcome",
      entityType: "voice_call",
      entityId: input.id,
      payload: input,
      at: now,
    });
  });
}
