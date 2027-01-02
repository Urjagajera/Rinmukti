/**
 * M9: plan, check and send invoice follow-ups.
 *
 * - planInvoiceReminders: the plan per open invoice follows its late-payment band and statutory
 *   due date; replanning cancels steps that no longer apply and never duplicates one.
 * - dispatchReminders: everything due today is checked and sent as ONE message per buyer;
 *   escalation steps become tasks for the seller. Timing blocks stay planned and are retried on
 *   the next run; other blocks are final and recorded with their reason.
 */
import { randomBytes, randomUUID } from "node:crypto";
import {
  chooseChannel,
  evaluateBuyerReminder,
  istDate,
  messageLanguage,
  planReminders,
  renderReminderMessage,
  renderReminderSubject,
  splitInvoicesForReminder,
  strongestTone,
  type InvoiceCheck,
  type ReminderChannel,
  type ReminderTone,
  type RiskBand,
} from "@rinmukti/core";
import { eligibleForVoice } from "./voice";
import { batches } from "./batches";
import { changeBuyer } from "./buyerDetails";
import type { Db } from "./client";
import { NotFoundError } from "./errors";
import { outreachHeld } from "./hold";
import { loadSellerSettings } from "./loadSettings";
import { rulesApproved } from "./setup";
import { appendAudit } from "./audit";
import { emailAllowed } from "./plans";
import { RECENT_CONTACTS, type ContactAdvice } from "./contactAdvice";
import { canEmail, deliverEmails, emailsLeftToday, type EmailSender } from "./email";

// ---------------------------------------------------------------------------------------------
// Outbox: where messages go. The mock keeps them in memory; a WhatsApp Cloud API or SMS gateway
// adapter implements the same interface.
// ---------------------------------------------------------------------------------------------

export interface OutgoingMessage {
  channel: ReminderChannel;
  to: string;
  body: string;
}

export interface Outbox {
  name: string;
  send(m: OutgoingMessage): Promise<{ ref: string }>;
}

export function memoryOutbox(): Outbox & { sent: Array<OutgoingMessage & { ref: string }> } {
  const sent: Array<OutgoingMessage & { ref: string }> = [];
  return {
    name: "mock",
    sent,
    async send(m) {
      const ref = `mock-${sent.length + 1}`;
      sent.push({ ...m, ref });
      return { ref };
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Planning
// ---------------------------------------------------------------------------------------------

export interface PlanResult {
  planned: number;
  cancelled: number;
}

/** (Re)plans reminders for every open, scored invoice of a seller, and cancels plans of settled ones. */
export async function planInvoiceReminders(tx: Db, sellerId: number): Promise<PlanResult> {
  const settled = await tx.query<{ id: number }>(
    `update invoice_reminders r set status = 'cancelled', decided_at = now()
       from invoices i
      where i.id = r.invoice_id and i.seller_id = $1 and r.status = 'planned' and i.status in ('paid', 'written_off')
      returning r.id`,
    [sellerId],
  );
  let cancelled = settled.rows.length;
  let planned = 0;
  const { schedule } = await loadSellerSettings(tx, sellerId);

  const open = await tx.query<{ id: number; due_date: string; late_band: RiskBand; msmed_applies: boolean | null; statutory_due_date: string | null }>(
    `select id, due_date::text, late_band, msmed_applies, statutory_due_date::text
       from invoices where seller_id = $1 and status not in ('paid', 'written_off') and late_band is not null`,
    [sellerId],
  );
  for (const batch of batches(open.rows)) {
    const steps = JSON.stringify(batch.flatMap((inv) =>
      planReminders(inv.due_date, inv.late_band, inv.msmed_applies ? inv.statutory_due_date : null, schedule)
        .map((s) => ({ invoice: inv.id, tone: s.tone, days: s.offsetDays, date: s.date }))));
    const gone = await tx.query(
      `update invoice_reminders r set status = 'cancelled', decided_at = now()
        where r.invoice_id = any($1::bigint[]) and r.status = 'planned' and not exists (
          select 1 from jsonb_to_recordset($2::jsonb) as s(invoice bigint, tone text, days int)
           where s.invoice = r.invoice_id and s.tone = r.tone and s.days = r.offset_days)
        returning r.id`,
      [batch.map((inv) => inv.id), steps],
    );
    cancelled += gone.rows.length;
    const saved = await tx.query(
      // distinct: a step listed twice in the settings would otherwise touch the same row twice in one statement.
      `insert into invoice_reminders (invoice_id, offset_days, tone, planned_for)
       select distinct s.invoice, s.days, s.tone, s.date from jsonb_to_recordset($1::jsonb) as s(invoice bigint, tone text, days int, date date)
       on conflict (invoice_id, tone, offset_days) do update
         set status = 'planned', planned_for = excluded.planned_for, decided_at = null
         where invoice_reminders.status = 'cancelled'
            -- A corrected due date moves the steps still waiting; steps already sent stay as they were.
            or (invoice_reminders.status = 'planned' and invoice_reminders.planned_for <> excluded.planned_for)
       returning id`,
      [steps],
    );
    planned += saved.rows.length;
  }
  return { planned, cancelled };
}

// ---------------------------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------------------------

export interface DispatchResult {
  /** True when nothing was sent because the owner has not approved the rules yet. */
  setupNeeded?: boolean;
  messagesSent: number;
  /** Real emails in this run, including retries of earlier ones. waiting = will be tried again. */
  emails: { sent: number; waiting: number; failed: number };
  invoicesCovered: number;
  superseded: number;
  ownerTasks: number;
  /** Buyers whose message waits for a permitted time (stays planned). */
  deferred: Array<{ buyerId: number; nextAllowedAt: string | null; blockedBy: string[] }>;
  /** Buyers with neither phone nor email: their reminders stay planned until the owner adds one. */
  waitingForPhone: number;
  /** Reminders stopped for good, with the reason. */
  blocked: Array<{ reminderId: number; invoiceId: number; rule: string; detail: string }>;
}

interface DueRow {
  id: number;
  invoice_id: number;
  tone: ReminderTone;
  offset_days: number;
  planned_for: string;
  status: string;
  buyer_id: number;
  invoice_number: string;
  outstanding: string;
  due_date: string;
  msmed_applies: boolean | null;
  s43bh_applies: boolean | null;
  statutory_due_date: string | null;
}

export async function dispatchReminders(
  db: Db,
  sellerId: number,
  now: Date,
  outbox: Outbox,
  opts: { baseUrl: string; email?: EmailSender },
): Promise<DispatchResult> {
  const today = istDate(now);
  const result: DispatchResult = { messagesSent: 0, emails: { sent: 0, waiting: 0, failed: 0 }, invoicesCovered: 0, superseded: 0, ownerTasks: 0, deferred: [], waitingForPhone: 0, blocked: [] };

  if (await outreachHeld(db)) return result;
  // A new business: its plan is visible, but nothing goes out until the owner has approved the rules.
  if (!(await rulesApproved(db, sellerId))) return { ...result, setupNeeded: true };
  const policy = (await loadSellerSettings(db, sellerId)).contact;
  const seller = (await db.query<{ legal_name: string }>("select legal_name from sellers where id = $1", [sellerId])).rows[0];
  if (!seller) throw new Error(`seller ${sellerId} not found`);

  const due = (await db.query<DueRow>(
    `select r.id, r.invoice_id, r.tone, r.offset_days, r.planned_for::text, i.status::text as status, i.buyer_id,
            i.invoice_number, (i.amount - i.amount_paid)::text as outstanding, i.due_date::text,
            i.msmed_applies, i.s43bh_applies, i.statutory_due_date::text
       from invoice_reminders r join invoices i on i.id = r.invoice_id
      where i.seller_id = $1 and r.status = 'planned' and r.planned_for <= $2::date
        and i.status not in ('paid','written_off')
        and not exists (select 1 from invoice_disputes d where d.invoice_id = i.id and d.resolved_at is null)
        -- The buyer says it is paid: wait until the business has checked.
        and not exists (select 1 from payment_proofs f where f.buyer_id = i.buyer_id and f.state = 'waiting' and i.id = any(f.invoice_ids))
        -- The buyer gave a date: wait for it.
        and not exists (select 1 from invoice_promises p where p.invoice_id = i.id and p.status = 'active' and p.promised_on >= $2::date)
      -- The last buyer step of a bill is the one sent. On the same day that is the strongest, so a legal notice is never lost.
      order by r.invoice_id, r.planned_for, r.offset_days, array_position(array['FRIENDLY', 'FIRM', 'STATUTORY'], r.tone)`,
    [sellerId, today],
  )).rows;

  // Per invoice keep only the latest buyer step and the latest escalation; older due steps are superseded.
  const byInvoice = new Map<number, DueRow[]>();
  for (const r of due) byInvoice.set(Number(r.invoice_id), [...(byInvoice.get(Number(r.invoice_id)) ?? []), r]);
  const buyerSteps = new Map<number, DueRow[]>();
  await db.transaction(async (tx) => {
    for (const rows of byInvoice.values()) {
      const buyerStep = rows.filter((r) => r.tone !== "ESCALATE").at(-1);
      const escalation = rows.filter((r) => r.tone === "ESCALATE").at(-1);
      for (const r of rows) {
        if (r === buyerStep || r === escalation) continue;
        await tx.query("update invoice_reminders set status = 'superseded', decided_at = $2 where id = $1", [r.id, now]);
        result.superseded++;
      }
      // A missed promise may have opened a call task during this same scheduler run.
      const alreadyOpen = escalation && (await tx.query(
        "select 1 from invoice_reminders where invoice_id = $1 and status = 'owner_action' and owner_done_at is null",
        [escalation.invoice_id],
      )).rows.length;
      if (escalation && alreadyOpen) {
        await tx.query("update invoice_reminders set status = 'superseded', decided_at = $2 where id = $1", [escalation.id, now]);
        result.superseded++;
      } else if (escalation) {
        await tx.query("update invoice_reminders set status = 'owner_action', decided_at = $2 where id = $1", [escalation.id, now]);
        await appendAudit(tx, {
          actor: "system:reminders",
          action: "reminder.owner_task",
          entityType: "invoice",
          entityId: Number(escalation.invoice_id),
          payload: { reminderId: Number(escalation.id), offsetDays: escalation.offset_days },
          at: now,
        });
        result.ownerTasks++;
      }
      if (buyerStep) {
        const b = Number(buyerStep.buyer_id);
        buyerSteps.set(b, [...(buyerSteps.get(b) ?? []), buyerStep]);
      }
    }
  });

  // One transaction per buyer: a failed send leaves that buyer's reminders planned for the next run.
  for (const [buyerId, steps] of buyerSteps) {
    await db.transaction(async (tx) => {
      const buyer = (await tx.query<{
        name: string; contact_name: string | null; phone: string | null; email: string | null; preferred_language: string;
        whatsapp_opt_in: boolean; opted_out: boolean; pay_token: string | null;
      }>(
        `select name, contact_name, phone, email, preferred_language, whatsapp_opt_in,
                opted_out_at is not null as opted_out, pay_token
           from buyers where id = $1 for update`,
        [buyerId],
      )).rows[0]!;

      if (!buyer.phone && !buyer.email) {
        // Nowhere to send: stays planned until the owner adds a phone number.
        result.waitingForPhone++;
        return;
      }

      // The buyer may have opened a dispute after the due list was read, or sent proof of payment that nobody has checked yet.
      const paused = await tx.query<{ id: number }>(
        `select invoice_id::int as id from invoice_disputes where invoice_id = any($1::bigint[]) and resolved_at is null
         union select unnest(invoice_ids)::int from payment_proofs where state = 'waiting' and invoice_ids && $1::bigint[]`,
        [steps.map(s => s.invoice_id)],
      );
      const onHold = new Set(paused.rows.map(r => r.id));
      const current = steps.filter(s => !onHold.has(Number(s.invoice_id)));
      // Another run may have sent these steps, or the buyer may have paid or given a date, since the due list was read.
      const fresh = new Map((await tx.query<{ id: number; status: string; outstanding: string }>(
        `select r.id::int, i.status::text as status, (i.amount - i.amount_paid)::text as outstanding
           from invoice_reminders r join invoices i on i.id = r.invoice_id
          where r.id = any($1::bigint[]) and r.status = 'planned' and i.status not in ('paid', 'written_off')
            and not exists (select 1 from invoice_promises p where p.invoice_id = i.id and p.status = 'active' and p.promised_on >= $2::date)`,
        [current.map((s) => s.id), today],
      )).rows.map((r) => [r.id, r]));
      const { sendable, held } = splitInvoicesForReminder(current.filter((s) => fresh.has(Number(s.id))).map((s) => ({ ...s, ...fresh.get(Number(s.id))! })));
      for (const h of held) {
        await block(tx, h.invoice, h.check, now, result);
      }
      if (sendable.length === 0) return;

      const recent = await tx.query<{ sent_at: Date | string }>(
        `select at as sent_at from (${RECENT_CONTACTS}) c where buyer_id = $1 and at > $2`,
        [buyerId, new Date(now.getTime() - 7 * 86_400_000)],
      );
      const ctx = {
        optedOut: buyer.opted_out,
        whatsappOptIn: buyer.whatsapp_opt_in,
        hasEmail: Boolean(buyer.email),
        recentSends: recent.rows.map((r) => new Date(r.sent_at)),
      };
      // Email is the only channel that really delivers, so it wins whenever it can be used for this buyer.
      const email = opts.email && (await canEmail(tx, sellerId, buyer.email, opts.email)) && (await emailsLeftToday(tx, sellerId, today, opts.email)) > 0 && (await emailAllowed(tx, sellerId, today)) ? opts.email : null;
      const channel = email ? "EMAIL" : chooseChannel({ whatsappOptIn: buyer.whatsapp_opt_in, hasPhone: Boolean(buyer.phone), hasEmail: Boolean(buyer.email) });
      const decision = evaluateBuyerReminder(channel, now, ctx, policy);

      if (!decision.allowed) {
        const checks = JSON.stringify(decision.checks);
        if (decision.nextAllowedAt) {
          // Timing only: stays planned, picked up by a later run.
          await tx.query("update invoice_reminders set last_checks = $2 where id = any($1::bigint[])", [sendable.map((s) => s.id), checks]);
          result.deferred.push({ buyerId, nextAllowedAt: decision.nextAllowedAt.toISOString(), blockedBy: decision.blockedBy });
        } else {
          const failed = decision.checks.find((c) => !c.passed)!;
          for (const s of sendable) await block(tx, s, failed, now, result, checks);
        }
        await appendAudit(tx, {
          actor: "system:reminders",
          action: decision.nextAllowedAt ? "reminder.deferred" : "reminder.blocked",
          entityType: "buyer",
          entityId: buyerId,
          payload: { channel, blockedBy: decision.blockedBy, invoiceIds: sendable.map((s) => Number(s.invoice_id)) },
          at: now,
        });
        return;
      }

      let token = buyer.pay_token;
      if (!token) {
        token = randomBytes(12).toString("base64url");
        await tx.query("update buyers set pay_token = $2 where id = $1", [buyerId, token]);
      }
      const stopToken = email ? randomBytes(18).toString("base64url") : null;
      const tone = strongestTone(sendable.map((s) => s.tone));
      const pastStatutory = sendable.filter((s) => s.statutory_due_date !== null && s.statutory_due_date < today);
      const body = renderReminderMessage({
        language: buyer.preferred_language,
        tone,
        contactName: buyer.contact_name,
        buyerName: buyer.name,
        sellerName: seller.legal_name,
        asOf: today,
        invoices: sendable.map((s) => ({ number: s.invoice_number, outstanding: Number(s.outstanding), dueDate: s.due_date })),
        payUrl: `${opts.baseUrl.replace(/\/$/, "")}/b/${token}`,
        ...(email ? { stopUrl: `${opts.baseUrl.replace(/\/$/, "")}/stop/${stopToken}` } : {}),
        statutory: {
          msmed: pastStatutory.some((s) => s.msmed_applies),
          s43bh: pastStatutory.some((s) => s.s43bh_applies),
        },
      });
      const to = channel === "EMAIL" ? buyer.email! : buyer.phone!;
      // A real email is only saved here. It goes out below, once this is committed.
      const provider = email ? email.name : outbox.name;
      const ref = email ? null : (await outbox.send({ channel, to, body })).ref;
      const subject = email ? renderReminderSubject({ language: buyer.preferred_language, tone, sellerName: seller.legal_name }) : null;
      const invoiceIds = sendable.map((s) => Number(s.invoice_id));
      const msg = await tx.query<{ id: number }>(
        `insert into reminder_messages (seller_id, buyer_id, channel, tone, language, body, invoice_ids, provider,
           provider_ref, sent_at, sent_on, checks, delivery, recipient, delivery_key, next_attempt_at, subject, stop_token)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) returning id`,
        [sellerId, buyerId, channel, tone, messageLanguage(buyer.preferred_language), body, invoiceIds, provider,
         ref, now, today, JSON.stringify(decision.checks), email ? "sending" : "simulated", email ? to : null,
         email ? randomUUID() : null, email ? now : null, subject, stopToken],
      );
      const messageId = Number(msg.rows[0]!.id);
      await tx.query(
        "update invoice_reminders set status = 'sent', message_id = $2, decided_at = $3, last_checks = $4 where id = any($1::bigint[])",
        [sendable.map((s) => s.id), messageId, now, JSON.stringify(decision.checks)],
      );
      await appendAudit(tx, {
        actor: "system:reminders",
        action: email ? "reminder.queued" : "reminder.sent",
        entityType: "buyer",
        entityId: buyerId,
        payload: { messageId, channel, tone, invoiceIds, provider, providerRef: ref },
        at: now,
      });
      if (!email) result.messagesSent++;
      result.invoicesCovered += invoiceIds.length;
    });
  }
  if (opts.email) result.emails = await deliverEmails(db, sellerId, now, opts.email, opts.baseUrl);
  return result;
}

async function block(
  tx: Db,
  step: { id: number; invoice_id: number },
  check: InvoiceCheck,
  now: Date,
  result: DispatchResult,
  checks = JSON.stringify([check]),
) {
  await tx.query(
    "update invoice_reminders set status = 'blocked', decided_at = $2, last_checks = $3 where id = $1",
    [step.id, now, checks],
  );
  result.blocked.push({ reminderId: Number(step.id), invoiceId: Number(step.invoice_id), rule: check.rule, detail: check.detail });
}

// ---------------------------------------------------------------------------------------------
// Buyer preferences, link opens, owner tasks
// ---------------------------------------------------------------------------------------------

export async function setBuyerContactPreference(
  db: Db,
  sellerId: number,
  buyerCode: string,
  pref: { optedOut?: boolean; whatsappOptIn?: boolean; phone?: string; email?: string; language?: string },
  actor: string,
  at = new Date(),
): Promise<void> {
  const { phone, email, language, ...choices } = pref;
  await db.transaction(async (tx) => {
    const details = Object.fromEntries(Object.entries({ phone, email, language }).filter(([, v]) => v !== undefined));
    if (Object.keys(details).length) await changeBuyer(tx, sellerId, buyerCode, details, actor, at);
    if (choices.optedOut === undefined && choices.whatsappOptIn === undefined) return;
    const r = await tx.query<{ id: number }>(
      `update buyers set
         opted_out_at = case when $3::boolean is null then opted_out_at when $3 then coalesce(opted_out_at, $5) else null end,
         whatsapp_opt_in = coalesce($4::boolean, whatsapp_opt_in), updated_at = now()
       where seller_id = $1 and buyer_code = $2 returning id`,
      [sellerId, buyerCode.toUpperCase(), choices.optedOut ?? null, choices.whatsappOptIn ?? null, at],
    );
    if (!r.rows[0]) throw new NotFoundError("No such buyer");
    await appendAudit(tx, { actor, action: "buyer.contact_preference", entityType: "buyer", entityId: Number(r.rows[0].id), payload: choices, at });
  });
}

/** The buyer opened their payment link: marks the latest unopened message. Returns the buyer id, or null. */
export async function recordLinkOpened(db: Db, payToken: string, at = new Date()): Promise<number | null> {
  const r = await db.query<{ buyer_id: number }>(
    `update reminder_messages set link_opened_at = $2
      where id = (select m.id from reminder_messages m join buyers b on b.id = m.buyer_id
                   where b.pay_token = $1 and m.link_opened_at is null order by m.sent_at desc limit 1)
      returning buyer_id`,
    [payToken, at],
  );
  return r.rows[0] ? Number(r.rows[0].buyer_id) : null;
}

export interface OwnerTask {
  reminderId: number;
  callEligible: boolean;
  invoiceNumber: string;
  buyerName: string;
  /** Null until the owner adds one. */
  buyerPhone: string | null;
  outstanding: number;
  dueDate: string;
  statutoryDueDate: string | null;
  msmedApplies: boolean;
  createdOn: string;
  /** Planned date of the escalation step. */
  plannedFor: string;
  buyerCode: string;
  /** Date the buyer last promised and missed for this invoice. */
  missedPromise: string | null;
}

/** Escalations waiting for the seller, for open invoices only. Hidden while a promised date is still ahead. */
export async function getOwnerTasks(db: Db, sellerId: number, callsOnly = false): Promise<OwnerTask[]> {
  const r = await db.query<{
    id: number; call_eligible: boolean; invoice_number: string; name: string; phone: string | null; outstanding: string; due_date: string;
    statutory_due_date: string | null; msmed_applies: boolean | null; decided_at: Date | string;
    planned_for: string; buyer_code: string; missed: string | null;
  }>(
    `select r.id, (${eligibleForVoice}) as call_eligible, i.invoice_number, b.name, b.phone, r.planned_for::text, b.buyer_code, (i.amount - i.amount_paid)::text as outstanding, i.due_date::text,
            i.statutory_due_date::text, i.msmed_applies, r.decided_at,
            (select max(p.promised_on)::text from invoice_promises p where p.invoice_id = i.id and p.status = 'broken') as missed
       from invoice_reminders r join invoices i on i.id = r.invoice_id join buyers b on b.id = i.buyer_id
      where i.seller_id = $1 and r.status = 'owner_action' and r.owner_done_at is null and i.status not in ('paid', 'written_off', 'promise_to_pay', 'disputed')
        ${callsOnly ? `and b.seller_id=i.seller_id and ${eligibleForVoice} and trim(b.phone) <> ''` : ""}
      order by r.decided_at, r.id`,
    [sellerId],
  );
  return r.rows.map((x) => ({
    reminderId: Number(x.id),
    callEligible: x.call_eligible,
    invoiceNumber: x.invoice_number,
    buyerName: x.name,
    buyerPhone: x.phone,
    outstanding: Number(x.outstanding),
    dueDate: x.due_date,
    statutoryDueDate: x.statutory_due_date,
    msmedApplies: Boolean(x.msmed_applies),
    createdOn: istDate(new Date(x.decided_at)),
    plannedFor: x.planned_for,
    buyerCode: x.buyer_code,
    missedPromise: x.missed,
  }));
}

/** Why the owner cannot message this buyer on WhatsApp, or the ready link. */
export type WhatsAppBlock = { blocked: "opted_out" | "no_phone" | "no_consent" | "nothing_overdue" | "limit" | "hours" | "paused" | "unsure" };

export type WhatsAppOffer = { url: string } | WhatsAppBlock;
export type WhatsAppPreview = { ready: true } | WhatsAppBlock;

/** Only an explicit handoff may create a payment token. */
export function getTaskWhatsAppOffers(db: Db, sellerId: number, asOf: string, baseUrl: string, advice: Map<string, ContactAdvice>, preview: true): Promise<Map<string, WhatsAppPreview>>;
export function getTaskWhatsAppOffers(db: Db, sellerId: number, asOf: string, baseUrl: string, advice: Map<string, ContactAdvice>, preview?: false): Promise<Map<string, WhatsAppOffer>>;
/**
 * wa.me links with the message already written, per buyer code, for buyers with an open owner task.
 * The owner sends it from their own WhatsApp, so nothing is recorded as sent here. Same limits as
 * automatic messages on consent, opt-out and disputed invoices. With the advice (M79) also the same limit
 * per buyer, no second message while the last one may have arrived, and friendly words for a loyal buyer's first delay.
 */
export async function getTaskWhatsAppOffers(
  db: Db,
  sellerId: number,
  asOf: string,
  baseUrl: string,
  advice: Map<string, ContactAdvice>,
  preview = false,
): Promise<Map<string, WhatsAppOffer | WhatsAppPreview>> {
  const rows = (await db.query<{
    buyer_id: number; buyer_code: string; name: string; contact_name: string | null; phone: string | null; preferred_language: string;
    whatsapp_opt_in: boolean; opted_out: boolean; pay_token: string | null; legal_name: string; invoice_number: string | null;
    outstanding: string; due_date: string; statutory_due_date: string | null; msmed_applies: boolean; s43bh_applies: boolean;
  }>(
    `select b.id as buyer_id, b.buyer_code, b.name, b.contact_name, b.phone, b.preferred_language, b.whatsapp_opt_in,
            b.opted_out_at is not null as opted_out, b.pay_token, s.legal_name, i.invoice_number,
            (i.amount - i.amount_paid)::text as outstanding, i.due_date::text, i.statutory_due_date::text,
            i.msmed_applies, i.s43bh_applies
       from buyers b join sellers s on s.id = b.seller_id
       left join invoices i on i.buyer_id = b.id and i.status not in ('paid', 'written_off', 'disputed', 'promise_to_pay') and i.due_date < $2::date
        and i.amount > i.amount_paid
        and not exists (select 1 from payment_proofs f where f.buyer_id=b.id and f.state='waiting' and i.id=any(f.invoice_ids))
        and not exists (select 1 from invoice_disputes d where d.invoice_id=i.id and d.resolved_at is null)
        and not exists (select 1 from invoice_promises p where p.invoice_id=i.id and p.status='active')
      where b.seller_id = $1
        and exists (select 1 from invoice_reminders r join invoices t on t.id = r.invoice_id
                     where t.buyer_id = b.id and r.status = 'owner_action' and r.owner_done_at is null
                       and t.status not in ('paid', 'written_off', 'promise_to_pay', 'disputed'))
      order by b.id, i.due_date, i.id`,
    [sellerId, asOf],
  )).rows;

  const byBuyer = new Map<string, typeof rows>();
  for (const r of rows) byBuyer.set(r.buyer_code, [...(byBuyer.get(r.buyer_code) ?? []), r]);

  const offers = new Map<string, WhatsAppOffer | WhatsAppPreview>();
  for (const [code, list] of byBuyer) {
    const b = list[0]!;
    if (b.opted_out) { offers.set(code, { blocked: "opted_out" }); continue; }
    if (!b.phone?.trim()) { offers.set(code, { blocked: "no_phone" }); continue; }
    if (!b.whatsapp_opt_in) { offers.set(code, { blocked: "no_consent" }); continue; }
    const invoices = list.filter((r) => r.invoice_number !== null);
    if (invoices.length === 0) { offers.set(code, { blocked: "nothing_overdue" }); continue; }
    const a = advice.get(code);
    if (!a || a.approach === "unsure") { offers.set(code, { blocked: "unsure" }); continue; }
    if (a.paused) { offers.set(code, { blocked: "paused" }); continue; }
    if (a.limitReached) { offers.set(code, { blocked: "limit" }); continue; }

    if (a.outsideHours) { offers.set(code, { blocked: "hours" }); continue; }

    if (preview) { offers.set(code, { ready: true }); continue; }
    let token = b.pay_token;
    if (!token) {
      // Keeps a token another request may have set in the meantime.
      token = (await db.query<{ pay_token: string }>(
        "update buyers set pay_token = coalesce(pay_token, $2) where id = $1 returning pay_token",
        [b.buyer_id, randomBytes(12).toString("base64url")],
      )).rows[0]!.pay_token;
    }
    const pastStatutory = invoices.filter((r) => r.statutory_due_date !== null && r.statutory_due_date < asOf);
    const body = renderReminderMessage({
      language: b.preferred_language,
      tone: a?.approach === "gentle" ? "FRIENDLY" : pastStatutory.length ? "STATUTORY" : "FIRM",
      contactName: b.contact_name,
      buyerName: b.name,
      sellerName: b.legal_name,
      asOf,
      invoices: invoices.map((r) => ({ number: r.invoice_number!, outstanding: Number(r.outstanding), dueDate: r.due_date })),
      payUrl: `${baseUrl.replace(/\/$/, "")}/b/${token}`,
      statutory: { msmed: pastStatutory.some((r) => r.msmed_applies), s43bh: pastStatutory.some((r) => r.s43bh_applies) },
    });
    offers.set(code, { url: `https://wa.me/${b.phone.replace(/\D/g, "")}?text=${encodeURIComponent(body)}` });
  }
  return offers;
}
