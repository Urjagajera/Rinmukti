import { addDays, evaluateBuyerReminder } from "@rinmukti/core";
import type { Db } from "./client";
import { outreachHeld } from "./hold";
import { appendAudit } from "./audit";
import { RuleError } from "./errors";
import { loadSellerSettings } from "./loadSettings";
import { rulesApproved } from "./setup";
import { callAllowed } from "./plans";

type Schedule = {
  invoice: number;
  language: "en" | "hi" | "gu";
  days: 2 | 3 | null;
  date?: string;
  time: string;
  consent: true;
  speech?: boolean;
  delivery?: "simulated" | "twilio";
};
type Finish = {
  id: number;
  outcome: "callback" | "stop" | "paid_claim" | "dispute" | "promise" | "human" | "no_answer" | "cancel";
  callback?: string;
};

export const eligibleForVoice = `i.status in ('open','part_paid') and i.amount > i.amount_paid
  and b.opted_out_at is null and not b.voice_stopped and b.phone is not null
  and not exists (select 1 from invoice_disputes d where d.invoice_id=i.id and d.resolved_at is null)
  and not exists (select 1 from invoice_promises p where p.invoice_id=i.id and p.status='active')
  and not exists (select 1 from payment_proofs f where f.buyer_id=i.buyer_id and f.state='waiting' and i.id=any(f.invoice_ids))`;
const source = "invoices i join buyers b on b.id=i.buyer_id and b.seller_id=i.seller_id";
const calls = source + " join voice_calls v on v.invoice_id=i.id";

export async function voiceDesk(db: Db, seller: number) {
  const bills = await db.query(
    `select i.id::int, i.invoice_number as bill, b.name, i.due_date::text as due,
      b.preferred_language as lang from ${source} where i.seller_id=$1 and ${eligibleForVoice}
      and not exists (select 1 from voice_calls v where v.invoice_id=i.id and state in ('scheduled','simulated','dialing'))
      order by i.due_date desc,i.id`,
    [seller],
  );
  const history = await db.query(
    `select v.id::int, b.name, i.invoice_number as bill, v.language as lang,
    v.scheduled_at as scheduled, v.attempted_at as attempted, v.state, v.delivery, v.speech_step is not null as speech, v.reason, v.outcome, v.callback_at as callback
    from ${calls} where i.seller_id=$1 order by (v.state in ('scheduled','simulated','dialing')) desc,v.id desc`,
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

export interface VoiceDialer {
  allows(phone: string): boolean;
  speechEnabled: boolean;
  dial(id: number, phone: string, speech: boolean): Promise<void>;
  /** Looks up calls whose result never arrived. */
  reconcile?(seller: number, now: Date): Promise<void>;
}

export async function scheduleVoice(db: Db, seller: number, input: Schedule, now: Date, dialer?: VoiceDialer, actor = "owner:" + seller) {
  return db.transaction(async (tx) => {
    const bill = (
      await tx.query<{ due: string; phone: string }>(
        `select i.due_date::text as due,b.phone from ${source}
      where i.seller_id=$1 and i.id=$2 and ${eligibleForVoice} for update of b,i`,
        [seller, input.invoice],
      )
    ).rows[0];
    if (!bill || !input.consent) throw new RuleError("Bill unavailable or voice permission missing.");
    if (input.delivery === "twilio" && !dialer?.allows(bill.phone))
      throw new RuleError("Live calls require Twilio and an approved test number.");
    if (input.delivery === "twilio") {
      const room = await callAllowed(tx, seller, now);
      if (room !== "ok") throw new RuleError(room === "off" ? "Real calls are switched off in Plan and usage." : "This month's calls are used up. Nothing extra is charged.");
    }
    if (input.speech && (input.delivery !== "twilio" || !dialer?.speechEnabled))
      throw new RuleError("Spoken replies require an enabled Twilio speech reminder.");
    const date = input.days ? addDays(bill.due, -input.days) : input.date;
    const at = future(date + "T" + input.time, now);
    const row = (
      await tx.query<{ id: number }>(
        `insert into voice_calls(invoice_id,consent_phone,language,scheduled_at,created_at,delivery,speech_step)
      values ($1,$2,$3,$4,$5,$6,$7) on conflict do nothing returning id::int`,
        [input.invoice, bill.phone, input.language, at, now, input.delivery ?? "simulated", input.speech ? "menu" : null],
      )
    ).rows[0];
    if (!row) throw new RuleError("This bill already has a pending call.");
    await appendAudit(tx, {
      actor,
      action: "voice_scheduled",
      entityType: "voice_call",
      entityId: row.id,
      payload: input,
      at: now,
    });
    return row;
  });
}

/** Called inside the signed keypad webhook transaction, with the buyer and invoice locked. */
export async function requestVoiceFollowUp(tx: Db, callId: number) {
  await tx.query(
    `insert into invoice_reminders (invoice_id, offset_days, tone, planned_for, status, decided_at)
     select i.id, dates.day-i.due_date, 'ESCALATE', dates.day, 'owner_action', now()
       from voice_calls v join invoices i on i.id=v.invoice_id
       cross join (select (now() at time zone 'Asia/Kolkata')::date as day) dates
      where v.id=$1 and not exists (
        select 1 from invoice_reminders r where r.invoice_id=i.id and r.status='owner_action' and r.owner_done_at is null
      )
     on conflict (invoice_id,tone,offset_days) do update
       set status='owner_action', planned_for=excluded.planned_for, decided_at=excluded.decided_at,
           owner_done_at=null, owner_note=null`, [callId]);
}

/** A live call with no result after a day will not get one. Closing it frees the bill for another call. */
async function closeLostCalls(db: Db, seller: number, now: Date) {
  await db.transaction(async (tx) => {
    const lost = await tx.query<{ id: number }>(
      `update voice_calls set state='closed', reason='Twilio · unknown', speech_intent=null
        where state='dialing' and attempted_at < $2 and invoice_id in (select id from invoices where seller_id=$1) returning id::int`,
      [seller, new Date(+now - 86400000)]);
    for (const { id } of lost.rows)
      await appendAudit(tx, { actor: "scheduler", action: "voice_status", entityType: "voice_call", entityId: id, payload: { status: "unknown" }, at: now });
  });
}

// Claim once under the buyer lock. Only the winning worker dials, after commit.
export async function dispatchVoice(db: Db, seller: number, now: Date, dialer?: VoiceDialer) {
  await dialer?.reconcile?.(seller, now);
  await closeLostCalls(db, seller, now);
  if (await outreachHeld(db)) return;
  const due = await db.query<{ id: number }>(
    `select v.id::int from ${calls} where i.seller_id=$1
    and v.state='scheduled' and v.scheduled_at <= $2 order by v.scheduled_at,v.id`,
    [seller, now],
  );
  if (!due.rows.length || !(await rulesApproved(db, seller))) return;
  const policy = (await loadSellerSettings(db, seller)).contact;
  for (const { id } of due.rows) {
    const job = await db.transaction(async (tx) => {
      const call = (
        await tx.query<{ ok: boolean; buyer: number; delivery: string; speech: boolean; phone: string }>(
          `select (${eligibleForVoice} and b.phone=v.consent_phone) as ok,
      b.id::int as buyer, v.delivery,v.speech_step is not null as speech,v.consent_phone as phone from ${calls} where i.seller_id=$1 and v.id=$2 and v.state='scheduled'
      and v.scheduled_at <= $3 for update of b,i,v`,
          [seller, id, now],
        )
      ).rows[0];
      if (!call) return;
      let state = "skipped",
        reason: string | null = "Bill or contact no longer eligible";
      let retry: Date | null = null;
      if (call.ok && call.delivery === "twilio" && !dialer?.allows(call.phone)) {
        reason = "Live calling disabled or number no longer approved";
      } else if (call.ok) {
        const recent = await tx.query<{ at: Date }>(
          `select sent_at as at from reminder_messages where buyer_id=$1 and sent_at>$2 and delivery not in ('failed','cancelled')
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
        state = gate.allowed ? (call.delivery === "twilio" ? "dialing" : "simulated") : retry ? "scheduled" : "skipped";
        reason = gate.blockedBy.join(", ") || null;
        const room = state === "dialing" ? await callAllowed(tx, seller, now) : "ok";
        if (room !== "ok") [state, reason] = ["skipped", room === "off" ? "Real calls are switched off" : "This month's calls are used up"];
      }
      await tx.query(
        `update voice_calls set state=$2, reason=$3, scheduled_at=coalesce($4,scheduled_at),
      attempted_at=$5, speech_step=case when $6 then speech_step else null end where id=$1`,
        [id, state, reason, retry, state === "simulated" || state === "dialing" ? now : null, dialer?.speechEnabled ?? false],
      );
      await appendAudit(tx, {
        actor: "scheduler",
        action: "voice_checked",
        entityType: "voice_call",
        entityId: id,
        payload: { state, reason, retry },
        at: now,
      });
      return state === "dialing" ? call : undefined;
    });
    if (job && dialer) await dialer.dial(id, job.phone, job.speech && dialer.speechEnabled);
  }
}

export async function finishVoice(db: Db, seller: number, input: Finish, now: Date, actor = "owner:" + seller) {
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
      actor,
      action: "voice_outcome",
      entityType: "voice_call",
      entityId: input.id,
      payload: input,
      at: now,
    });
  });
}
