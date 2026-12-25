/**
 * M53: sending reminder emails for real, at most once each.
 *
 * dispatchReminders saves the message first (delivery "sending") and commits. Only then is the provider called,
 * always with the message's own key, so a crash, a timeout or two runs at once cannot send the same reminder twice.
 * An unclear answer is retried with that key while the provider still remembers it, then reported as unknown.
 */
import { evaluateBuyerReminder, istDate } from "@rinmukti/core";
import { appendAudit } from "./audit";
import type { Db } from "./client";
import { NotFoundError, RuleError } from "./errors";
import { loadSellerSettings } from "./loadSettings";

export interface OutgoingEmail {
  key: string;
  to: string;
  fromName: string;
  replyTo: string;
  subject: string;
  text: string;
  stopUrl: string;
}
export type SendOutcome =
  | { status: "accepted"; ref: string }
  /** Certainly not sent, and trying again would not help. */
  | { status: "refused"; note: string }
  /** Try again with the same key. maybeSent: the provider may have taken it. */
  | { status: "retry"; note: string; maybeSent: boolean };

export interface EmailSender {
  name: string;
  allows(address: string): boolean;
  send(email: OutgoingEmail): Promise<SendOutcome>;
}

const MAX_ATTEMPTS = 5;
const RETRY_MINUTES = 10;
/** The provider remembers a key for 24 hours. After that a retry could be a second email. */
const KEY_HOURS = 23;

export const EMAIL_ADDRESS = /^[^\s@<>,;"]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

export async function getEmailSettings(db: Db, sellerId: number) {
  const r = (await db.query<{ enabled: boolean; replyTo: string | null }>(
    `select email_reminders as enabled, reply_to_email as "replyTo" from sellers where id = $1`, [sellerId])).rows[0];
  if (!r) throw new NotFoundError("No such business");
  return r;
}

export async function setEmailReminders(db: Db, sellerId: number, enabled: boolean, replyTo: string | null, actor: string, at: Date) {
  const address = replyTo?.trim() || null;
  if (address && !EMAIL_ADDRESS.test(address)) throw new RuleError("Enter a full email address, such as name@business.in.");
  if (enabled && !address) throw new RuleError("Enter the address where buyers' replies should go.");
  await db.transaction(async (tx) => {
    await tx.query("update sellers set email_reminders = $2, reply_to_email = $3 where id = $1", [sellerId, enabled, address]);
    await appendAudit(tx, { actor, action: "settings.email_reminders", entityType: "seller", entityId: sellerId, payload: { enabled }, at });
  });
}

/** Whether this buyer's next reminder can really go out by email. An address that bounced for good is not tried again. */
export async function canEmail(tx: Db, sellerId: number, buyerId: number, address: string | null, sender: EmailSender | undefined) {
  if (!sender || !address || !EMAIL_ADDRESS.test(address) || !sender.allows(address)) return false;
  const r = (await tx.query<{ ok: boolean }>(
    `select s.email_reminders and not exists (
       select 1 from reminder_messages m where m.buyer_id = $2 and lower(m.recipient) = lower($3) and m.delivery = 'bounced' and m.delivery_note = 'permanent'
     ) as ok from sellers s where s.id = $1`, [sellerId, buyerId, address])).rows[0];
  return Boolean(r?.ok);
}

interface Claimed {
  id: number; key: string; to: string; body: string; subject: string; seller: string; replyTo: string; token: string; attempts: number;
}

/** Sends this seller's waiting emails, first attempts and retries alike. */
export async function deliverEmails(db: Db, sellerId: number, now: Date, sender: EmailSender, baseUrl: string) {
  const out = { sent: 0, waiting: 0, failed: 0 };
  const policy = (await loadSellerSettings(db, sellerId)).contact;
  for (;;) {
    const job = await db.transaction(async (tx): Promise<Claimed | "skip" | null> => {
      const m = (await tx.query<Claimed & {
        buyer: number; maybe: boolean; savedAt: Date; optedOut: boolean; stale: boolean; on: boolean; tone: string;
      }>(
        `select m.id::int, m.delivery_key::text as key, m.recipient as "to", m.body, m.subject, m.attempts, m.maybe_sent as maybe,
                m.sent_at as "savedAt", m.buyer_id::int as buyer, s.legal_name as seller, s.reply_to_email as "replyTo", s.email_reminders as on,
                b.pay_token as token, b.opted_out_at is not null as "optedOut",
                exists (select 1 from invoices i where i.id = any(m.invoice_ids) and (i.status in ('paid', 'written_off', 'disputed')
                  or exists (select 1 from invoice_promises p where p.invoice_id = i.id and p.status = 'active' and p.promised_on >= $3::date))) as stale
           from reminder_messages m join sellers s on s.id = m.seller_id join buyers b on b.id = m.buyer_id
          where m.seller_id = $1 and m.provider = $2 and m.delivery = 'sending' and m.next_attempt_at <= $4
          order by m.id limit 1 for update of m skip locked`,
        [sellerId, sender.name, istDate(now), now],
      )).rows[0];
      if (!m) return null;

      const tooLate = now.getTime() - new Date(m.savedAt).getTime() > KEY_HOURS * 3_600_000;
      if (m.optedOut || m.stale || !m.on || tooLate || m.attempts >= MAX_ATTEMPTS) {
        const gaveUp = m.attempts >= MAX_ATTEMPTS || tooLate;
        await finish(tx, m.id, m.maybe ? "unknown" : gaveUp ? "failed" : "cancelled", gaveUp ? "gave_up" : "no_longer_needed", now);
        // Nothing went out, so bills that are still due go back in the plan for a fresh message.
        if (!m.maybe && !gaveUp) await tx.query("update invoice_reminders set status = 'planned', message_id = null, decided_at = null where message_id = $1", [m.id]);
        if (gaveUp) out.failed++;
        return "skip";
      }
      if (m.attempts > 0) {
        // A retry hours later must not arrive at night. Limits per day were already counted when it was saved.
        const timing = evaluateBuyerReminder("EMAIL", now, { optedOut: false, whatsappOptIn: false, hasEmail: true, recentSends: [] }, policy);
        if (!timing.allowed) {
          await tx.query("update reminder_messages set next_attempt_at = $2 where id = $1", [m.id, timing.nextAllowedAt ?? new Date(now.getTime() + 3_600_000)]);
          out.waiting++;
          return "skip";
        }
      }
      // Claimed: another run leaves it alone until then, even if this process dies now.
      await tx.query("update reminder_messages set attempts = attempts + 1, next_attempt_at = $2 where id = $1",
        [m.id, new Date(now.getTime() + RETRY_MINUTES * 60_000 * (m.attempts + 1))]);
      return m;
    });
    if (!job) return out;
    if (job === "skip") continue;

    const result = await sender.send({
      key: job.key, to: job.to, fromName: job.seller, replyTo: job.replyTo, subject: job.subject, text: job.body,
      stopUrl: `${baseUrl.replace(/\/$/, "")}/b/${job.token}/stop`,
    }).catch((): SendOutcome => ({ status: "retry", note: "no_answer", maybeSent: true }));

    // "and delivery = 'sending'": the provider's own report may already have arrived and knows better.
    if (result.status === "accepted") {
      await db.query("update reminder_messages set provider_ref = $2 where id = $1", [job.id, result.ref]);
      await finish(db, job.id, "submitted", null, now);
      out.sent++;
    } else if (result.status === "refused") {
      await finish(db, job.id, "failed", result.note, now);
      out.failed++;
    } else {
      await db.query("update reminder_messages set delivery_note = $2, maybe_sent = maybe_sent or $3 where id = $1 and delivery = 'sending'", [job.id, result.note, result.maybeSent]);
      out.waiting++;
    }
  }
}

async function finish(db: Db, id: number, delivery: string, note: string | null, at: Date) {
  await db.query("update reminder_messages set delivery = $2, delivery_note = $3, delivery_at = $4, next_attempt_at = null where id = $1 and delivery = 'sending'", [id, delivery, note, at]);
}

/** What the provider reports later, in any order and possibly more than once. A later stage never goes back to an earlier one. */
const STAGE = { cancelled: 0, sending: 0, unknown: 0, submitted: 1, delivered: 2, failed: 3, bounced: 3, complained: 4 } as const;

export async function applyEmailReport(
  db: Db, provider: string, report: { key: string; ref: string; state: "submitted" | "delivered" | "failed" | "bounced" | "complained"; note: string | null }, at: Date,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const m = (await tx.query<{ id: number; buyer: number; delivery: keyof typeof STAGE }>(
      "select id::int, buyer_id::int as buyer, delivery from reminder_messages where provider = $1 and delivery_key::text = $2 for update",
      [provider, report.key],
    )).rows[0];
    if (!m || STAGE[report.state] <= STAGE[m.delivery]) return false;
    await tx.query(
      "update reminder_messages set delivery = $2, delivery_note = $3, delivery_at = $4, provider_ref = coalesce(provider_ref, $5), next_attempt_at = null where id = $1",
      [m.id, report.state, report.note, at, report.ref],
    );
    if (report.state === "complained") await stopBuyer(tx, m.buyer, "system:email", "spam_report", at);
    return true;
  });
}

async function stopBuyer(tx: Db, buyerId: number, actor: string, reason: string, at: Date) {
  const r = await tx.query("update buyers set opted_out_at = $2, updated_at = $2 where id = $1 and opted_out_at is null returning id", [buyerId, at]);
  if (r.rows.length) {
    await appendAudit(tx, { actor, action: "buyer.contact_preference", entityType: "buyer", entityId: buyerId, payload: { optedOut: true, reason }, at });
  }
}

/** The buyer pressed "Stop reminders". Returns the seller's name, or null for an unknown link. */
export async function stopRemindersByLink(db: Db, token: string, at: Date): Promise<string | null> {
  return db.transaction(async (tx) => {
    const b = (await tx.query<{ id: number; seller: string }>(
      "select b.id::int, s.legal_name as seller from buyers b join sellers s on s.id = b.seller_id where b.pay_token = $1 for update of b", [token])).rows[0];
    if (!b) return null;
    await stopBuyer(tx, b.id, `buyer:${b.id}`, "stop_link", at);
    return b.seller;
  });
}
