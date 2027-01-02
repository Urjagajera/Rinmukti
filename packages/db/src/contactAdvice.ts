/** M79: the facts behind the advice next to a planned reminder and a call, read from the same records sending uses. */
import {
  ADVICE_RULES, approachTo, callState, chooseChannel, describeDelivery, evaluateBuyerReminder, istDate,
  type Approach, type ContactFacts, type Hold,
} from "@rinmukti/core";
import { outreachHeld } from "./hold";
import { rulesApproved } from "./setup";
import { eligibleForVoice } from "./voice";
import type { Db } from "./client";
import { listPlans } from "./installments";
import { loadSellerSettings } from "./loadSettings";
import { promiseHistory } from "./promiseHistory";

/** What counts towards the limit per buyer, on any channel. Sending and advice share it, so they cannot disagree. */
export const RECENT_CONTACTS = `
  select buyer_id, sent_at as at, 'message' as kind, channel, delivery as state, null as reason
    from reminder_messages where delivery not in ('failed', 'cancelled')
  union all select i.buyer_id, v.attempted_at, 'call', 'CALL', v.state, v.reason
    from voice_calls v join invoices i on i.id = v.invoice_id where v.delivery = 'twilio'`;

export interface ContactAdvice extends ContactFacts {
  approach: Approach;
  whatsappOptIn: boolean;
  voiceStopped: boolean;
  hasPhone: boolean;
  /** Buyer-level gate only. A particular bill still needs the voice eligibility check. */
  callAllowed: boolean;
  paused: boolean;
  outsideHours: boolean;
  /** Messages and calls in the last 7 days. */
  contacts: number;
  /** When the business's own rules allow the next reminder. Null when that is now, or never. */
  nextAllowed: string | null;
  /** The limit per buyer is used up, not only the hour or the day. */
  limitReached: boolean;
  holds: Hold[];
}

const { historyDays, lateAfterDays, replyDays } = ADVICE_RULES;

/** By buyer code, for the buyers asked about. */
export async function contactAdvice(db: Db, sellerId: number, now: Date, codes: string[]): Promise<Map<string, ContactAdvice>> {
  if (!codes.length) return new Map();
  const today = istDate(now);
  const paused = await outreachHeld(db) || !(await rulesApproved(db, sellerId));
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
  const [settings, promises, plans, buyers] = [
    await loadSellerSettings(db, sellerId), await promiseHistory(db, sellerId, today), await listPlans(db, sellerId),
    (await db.query<{
      id: number; code: string; eligibleBill: boolean; voiceStopped: boolean; optedOut: boolean; whatsappOptIn: boolean; hasPhone: boolean; hasEmail: boolean;
      paidBills: number; lateBills: number; overdueDays: number; reply: ContactFacts["reply"];
      recent: Array<{ at: string; kind: "message" | "call"; channel: string; state: string; reason: string | null }>;
      holds: Array<Hold & { id: number }>;
    }>(
      `select b.id::int, b.buyer_code as code, b.opted_out_at is not null as "optedOut", b.whatsapp_opt_in as "whatsappOptIn",
              exists (select 1 from invoices i where i.buyer_id=b.id and i.seller_id=b.seller_id and ${eligibleForVoice}) as "eligibleBill",
              b.voice_stopped as "voiceStopped", coalesce(trim(b.phone),'') <> '' as "hasPhone", b.email is not null as "hasEmail", paid.n as "paidBills", paid.late as "lateBills",
              coalesce((select max($2::date - i.due_date) from invoices i
                         where i.buyer_id = b.id and i.status in ('open', 'part_paid') and i.due_date < $2::date), 0) as "overdueDays",
              (select json_build_object('kind', r.kind, 'on', (r.at at time zone 'Asia/Kolkata')::date::text) from (
                 select w.intent as kind, w.created_at as at from whatsapp_exchanges w
                  where w.buyer_id = b.id and w.needs_owner and w.owner_reply is null and w.intent in ('paid_claim', 'dispute', 'callback', 'human')
                 union all
                 -- Answered once the owner finished a task for this buyer after the call.
                 select v.outcome, v.attempted_at from voice_calls v join invoices i on i.id = v.invoice_id
                  where i.buyer_id = b.id and v.outcome in ('paid_claim', 'dispute', 'callback', 'human')
                    and not exists (select 1 from invoice_reminders t join invoices x on x.id = t.invoice_id
                                     where x.buyer_id = b.id and t.owner_done_at > v.attempted_at)
                 union all
                 select 'plan', p.requested_at from installment_plans p where p.buyer_id = b.id and p.status = 'pending' and p.proposed_by = 'buyer'
               ) r where r.at > $4::timestamptz - interval '${replyDays} days' and r.at <= $4 order by r.at desc limit 1) as reply,
              coalesce((select json_agg(c order by c.at desc) from (${RECENT_CONTACTS}) c where c.buyer_id = b.id and c.at > $5 and c.at <= $4), '[]') as recent,
              coalesce((select json_agg(h) from (
                 select i.id::int, i.invoice_number as bill, 'dispute' as kind, (d.opened_at at time zone 'Asia/Kolkata')::date::text as on
                   from invoice_disputes d join invoices i on i.id = d.invoice_id where i.buyer_id = b.id and d.resolved_at is null
                 union all
                 select i.id::int, i.invoice_number, 'proof', (f.sent_at at time zone 'Asia/Kolkata')::date::text
                   from payment_proofs f join invoices i on i.buyer_id=f.buyer_id and i.id=any(f.invoice_ids)
                  where f.buyer_id=b.id and f.state='waiting'
                 union all
                 select i.id::int, i.invoice_number, 'promise', p.promised_on::text
                   from invoice_promises p join invoices i on i.id = p.invoice_id
                  where i.buyer_id = b.id and p.status = 'active' and p.promised_on >= $2::date
               ) h), '[]') as holds
         from buyers b cross join lateral (
           select count(*)::int as n, (count(*) filter (where paid_on > due_date + ${lateAfterDays}))::int as late
             from invoices where buyer_id = b.id and status = 'paid' and not disputed_in_past
                             and paid_on > $2::date - ${historyDays} and paid_on <= $2::date) paid
        where b.seller_id = $1 and b.buyer_code = any($3::text[])`,
      [sellerId, today, codes, now, weekAgo],
    )).rows,
  ];
  // A plan's promise carries its last date. The next payment is the day to look again.
  const nextStep = new Map(plans.filter((p) => p.status === "active").map((p) => [p.invoice, p.schedule.find((s) => s.remaining > 0)?.date]));

  return new Map(buyers.map((b) => {
    const last = b.recent[0];
    const channel = chooseChannel(b);
    const ctx = { ...b, recentSends: b.recent.map((r) => new Date(r.at)) };
    const decision = evaluateBuyerReminder(channel, now, ctx, settings.contact);
    // Returning a call the buyer asked for is not one more reminder, so the limit does not count. Hours and stops still do.
    const askedForCall = b.reply?.kind === "callback" || b.reply?.kind === "human";
    const voice = evaluateBuyerReminder("VOICE", now, askedForCall ? { ...ctx, recentSends: [] } : ctx, settings.contact);
    const facts: ContactFacts = {
      optedOut: b.optedOut, reply: b.reply, paidBills: b.paidBills, lateBills: b.lateBills, overdueDays: b.overdueDays,
      missedDates: promises.get(b.id)?.missed ?? 0,
      last: last ? { on: istDate(new Date(last.at)), channel: last.channel,
        unsure: describeDelivery({ kind: last.kind, state: last.kind === "call" ? callState(last.state, last.reason) : last.state }).group === "unknown" } : null,
    };
    return [b.code, {
      whatsappOptIn: b.whatsappOptIn, voiceStopped: b.voiceStopped, hasPhone: b.hasPhone,
      paused, callAllowed: !paused && b.eligibleBill && b.hasPhone && !b.voiceStopped && voice.allowed,
      outsideHours: decision.blockedBy.some(r => r === "BUSINESS_HOURS" || r === "WORKING_DAY"),
      ...facts, approach: approachTo(facts), contacts: b.recent.length,
      nextAllowed: decision.nextAllowedAt?.toISOString() ?? null, limitReached: decision.blockedBy.includes("FREQUENCY_CAP"),
      holds: b.holds.map(({ id, ...h }) => (h.kind === "promise" && nextStep.get(id) ? { ...h, kind: "plan" as const, on: nextStep.get(id)! } : h)),
    }];
  }));
}
