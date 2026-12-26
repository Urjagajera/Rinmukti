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
import { outreachHeld } from "./hold";
import { NotFoundError, RuleError } from "./errors";
import { loadSellerSettings } from "./loadSettings";
import { emailAllowed } from "./plans";

export interface OutgoingEmail {
  key: string;
  to: string;
  fromName: string;
  replyTo: string;
  subject: string;
  text: string;
  /** Only for reminders. A code someone just asked for has nothing to stop. */
  stopUrl?: string;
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
  /** Most emails one business may send in a day (India time), so no single account can flood people. */
  dailyLimit: number;
  send(email: OutgoingEmail): Promise<SendOutcome>;
  /** What the provider now knows about an email it took. Null when it cannot say. */
  check?(ref: string): Promise<EmailReport | null>;
}

/** A later stage of an email. note is a short code of ours, never the provider's text. */
export interface EmailReport { state: "submitted" | "delivered" | "failed" | "bounced" | "complained"; note: string | null }

const MAX_ATTEMPTS = 5;
/** Reports normally arrive by webhook. When none has, the provider is asked, hourly for this long. */
const CHECK_DAYS = 3;
const CHECKS_PER_RUN = 20;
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

/** Whether this address may get a real email from this business now. Checked when a message is saved and before every attempt. */
export async function canEmail(tx: Db, sellerId: number, address: string | null, sender: EmailSender | undefined) {
  if (!sender || !address || !EMAIL_ADDRESS.test(address) || !sender.allows(address)) return false;
  const r = (await tx.query<{ ok: boolean }>(
    `select s.email_reminders and not exists (
       select 1 from email_stops e where e.address = lower($2) and (e.seller_id = s.id or e.seller_id is null)
     ) as ok from sellers s where s.id = $1`, [sellerId, address])).rows[0];
  return Boolean(r?.ok);
}

/** Room left today, or none when the month's emails are used up. Counts what was saved for sending, sent or not, except messages dropped before any attempt. */
export async function emailsLeftToday(tx: Db, sellerId: number, today: string, sender: EmailSender): Promise<number> {
  // One business at a time, so two runs cannot both use the last place. Its own lock, not the seller row: an import
  // takes that row before a buyer's, and this comes after a buyer's.
  await tx.query("select pg_advisory_xact_lock(53, $1::int)", [sellerId]);
  if (!(await emailAllowed(tx, sellerId, today))) return 0;
  const r = (await tx.query<{ n: number }>(
    "select count(*)::int as n from reminder_messages where seller_id = $1 and sent_on = $2 and delivery not in ('simulated', 'cancelled')", [sellerId, today])).rows[0]!;
  return Math.max(0, sender.dailyLimit - r.n);
}

/** Stops an address for one business, or for every business when sellerId is null. */
async function stopAddress(tx: Db, sellerId: number | null, address: string, reason: "stop_link" | "bounced" | "spam_report", at: Date) {
  await tx.query("insert into email_stops (seller_id, address, reason, created_at) values ($1, lower($2), $3, $4) on conflict do nothing", [sellerId, address, reason, at]);
}

interface Claimed {
  id: number; key: string; to: string; body: string; subject: string; seller: string; replyTo: string; stopToken: string; attempts: number; maybe: boolean;
}

/** Sends this seller's waiting emails, first attempts and retries alike. */
export async function deliverEmails(db: Db, sellerId: number, now: Date, sender: EmailSender, baseUrl: string) {
  const out = { sent: 0, waiting: 0, failed: 0 };
  if (await outreachHeld(db)) return out;
  const policy = (await loadSellerSettings(db, sellerId)).contact;
  for (;;) {
    const job = await db.transaction(async (tx): Promise<Claimed | "skip" | null> => {
      const next = (await tx.query<{ id: number; buyer: number }>(
        `select id::int, buyer_id::int as buyer from reminder_messages
          where seller_id = $1 and provider = $2 and delivery = 'sending' and next_attempt_at <= $3 order by id limit 1`,
        [sellerId, sender.name, now],
      )).rows[0];
      if (!next) return null;
      // The buyer first, then the message, as everywhere else. A correction to the address either lands before this
      // and is seen below, or waits until the message is marked as possibly sent and then retires the payment link.
      await tx.query("select 1 from buyers where id = $1 for update", [next.buyer]);
      const m = (await tx.query<Claimed & {
        buyer: number; savedAt: Date; optedOut: boolean; stale: boolean; moved: boolean;
      }>(
        `select m.id::int, m.delivery_key::text as key, m.recipient as "to", m.body, m.subject, m.attempts, m.maybe_sent as maybe,
                m.sent_at as "savedAt", m.buyer_id::int as buyer, s.legal_name as seller, s.reply_to_email as "replyTo",
                lower(b.email) is distinct from lower(m.recipient) as moved,
                m.stop_token as "stopToken", b.opted_out_at is not null as "optedOut",
                exists (select 1 from invoices i where i.id = any(m.invoice_ids) and (i.status in ('paid', 'written_off', 'disputed')
                  or exists (select 1 from invoice_promises p where p.invoice_id = i.id and p.status = 'active' and p.promised_on >= $2::date))) as stale
           from reminder_messages m join sellers s on s.id = m.seller_id join buyers b on b.id = m.buyer_id
          where m.id = $1 and m.delivery = 'sending' and m.next_attempt_at <= $3 for update of m`,
        [next.id, istDate(now), now],
      )).rows[0];
      if (!m) return "skip"; // another run took it while this one waited

      const tooLate = now.getTime() - new Date(m.savedAt).getTime() > KEY_HOURS * 3_600_000;
      // Also false when email was switched off, or the address was stopped, corrected or taken off the approved list.
      const mayGo = !m.moved && !m.optedOut && !m.stale && (await canEmail(tx, sellerId, m.to, sender));
      if (!mayGo || tooLate || m.attempts >= MAX_ATTEMPTS) {
        const gaveUp = m.attempts >= MAX_ATTEMPTS || tooLate;
        await finish(tx, m.id, m.maybe ? "unknown" : gaveUp ? "failed" : "cancelled", gaveUp ? "gave_up" : "no_longer_needed", now);
        // Nothing went out, so bills that are still due go back in the plan for a fresh message.
        if (!m.maybe && !gaveUp) await tx.query("update invoice_reminders set status = 'planned', message_id = null, decided_at = null where message_id = $1", [m.id]);
        if (gaveUp) out.failed++;
        return "skip";
      }
      // Every try, the first one too: a crash may have left it saved until a run at night. Limits per day were counted when it was saved.
      const timing = evaluateBuyerReminder("EMAIL", now, { optedOut: false, whatsappOptIn: false, hasEmail: true, recentSends: [] }, policy);
      if (!timing.allowed) {
        await tx.query("update reminder_messages set next_attempt_at = $2, delivery_note = 'contact_hours' where id = $1", [m.id, timing.nextAllowedAt ?? new Date(now.getTime() + 3_600_000)]);
        out.waiting++;
        return "skip";
      }
      // Claimed: another run leaves it alone until then, even if this process dies now. From here on it may have been
      // sent, until the provider clearly says otherwise.
      await tx.query("update reminder_messages set attempts = attempts + 1, maybe_sent = true, next_attempt_at = $2 where id = $1",
        [m.id, new Date(now.getTime() + RETRY_MINUTES * 60_000 * (m.attempts + 1))]);
      return m;
    });
    if (!job) break;
    if (job === "skip") continue;

    const result = await sender.send({
      key: job.key, to: job.to, fromName: job.seller, replyTo: job.replyTo, subject: job.subject, text: job.body,
      stopUrl: `${baseUrl.replace(/\/$/, "")}/stop/${job.stopToken}`,
    }).catch((): SendOutcome => ({ status: "retry", note: "no_answer", maybeSent: true }));

    // "and delivery = 'sending'": the provider's own report may already have arrived and knows better.
    if (result.status === "accepted") {
      await db.query("update reminder_messages set provider_ref = $2 where id = $1", [job.id, result.ref]);
      await finish(db, job.id, "submitted", null, now);
      out.sent++;
    } else if (result.status === "refused") {
      // An earlier attempt with no clear answer may still have gone out.
      if (!job.maybe) await db.query("update reminder_messages set maybe_sent = false where id = $1 and delivery = 'sending'", [job.id]);
      await finish(db, job.id, job.maybe ? "unknown" : "failed", result.note, now);
      out.failed++;
    } else {
      await db.query("update reminder_messages set delivery_note = $2, maybe_sent = $3 where id = $1 and delivery = 'sending'", [job.id, result.note, job.maybe || result.maybeSent]);
      out.waiting++;
      if (result.note === "busy") {
        // The provider asked us to slow down. The rest stay saved for the next run.
        out.waiting += (await db.query<{ n: number }>(
          "select count(*)::int as n from reminder_messages where seller_id = $1 and provider = $2 and delivery = 'sending' and next_attempt_at <= $3", [sellerId, sender.name, now])).rows[0]!.n;
        break;
      }
    }
  }
  await checkSubmitted(db, sellerId, now, sender);
  return out;
}

/** Asks about emails the provider took but never reported on, so a lost report does not leave them unconfirmed. */
async function checkSubmitted(db: Db, sellerId: number, now: Date, sender: EmailSender) {
  if (!sender.check) return;
  for (let i = 0; i < CHECKS_PER_RUN; i++) {
    const m = (await db.query<{ key: string; ref: string }>(
      `update reminder_messages set check_after = $3::timestamptz + interval '1 hour'
        where id = (select id from reminder_messages where seller_id = $1 and provider = $2 and delivery = 'submitted' and provider_ref is not null
                      and check_after <= $3 and sent_at > $3::timestamptz - make_interval(days => $4) order by check_after, id limit 1 for update skip locked)
        returning delivery_key::text as key, provider_ref as ref`, [sellerId, sender.name, now, CHECK_DAYS])).rows[0];
    if (!m) return;
    const found = await sender.check(m.ref).catch(() => null);
    if (!found) return; // not answering, or this key may only send: do not keep asking in this run
    await applyEmailReport(db, sender.name, { ...found, key: m.key, ref: m.ref }, now);
  }
}

async function finish(db: Db, id: number, delivery: string, note: string | null, at: Date) {
  await db.query("update reminder_messages set delivery = $2, delivery_note = $3, delivery_at = $4, next_attempt_at = null, check_after = $4::timestamptz + interval '10 minutes' where id = $1 and delivery = 'sending'", [id, delivery, note, at]);
}

/** What the provider reports later, in any order and possibly more than once. A later stage never goes back to an earlier one. */
const STAGE = { cancelled: 0, sending: 0, unknown: 0, submitted: 1, delivered: 2, failed: 3, bounced: 3, complained: 4 } as const;

export async function applyEmailReport(
  db: Db, provider: string, report: EmailReport & { key: string; ref: string }, at: Date,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await tx.query("select 1 from buyers where id = (select buyer_id from reminder_messages where provider = $1 and delivery_key::text = $2) for update", [provider, report.key]);
    const m = (await tx.query<{ id: number; buyer: number; seller: number; address: string; delivery: keyof typeof STAGE; note: string | null }>(
      "select id::int, buyer_id::int as buyer, seller_id::int as seller, recipient as address, delivery, delivery_note as note from reminder_messages where provider = $1 and delivery_key::text = $2 for update",
      [provider, report.key],
    )).rows[0];
    if (!m) return false;
    // A bounce found by asking has no reason. The report that follows may say the address is dead, and must still count.
    const reason = report.state === "bounced" && m.delivery === "bounced" && m.note === null && report.note !== null;
    if (STAGE[report.state] <= STAGE[m.delivery] && !reason) return false;
    await tx.query(
      "update reminder_messages set delivery = $2, delivery_note = $3, delivery_at = $4, provider_ref = coalesce(provider_ref, $5), next_attempt_at = null, check_after = $4::timestamptz + interval '10 minutes' where id = $1",
      [m.id, report.state, report.note, at, report.ref],
    );
    if (report.state === "bounced" && report.note === "permanent") await stopAddress(tx, m.seller, m.address, "bounced", at);
    if (report.state === "complained") {
      await stopAddress(tx, null, m.address, "spam_report", at);
      await stopBuyer(tx, m.buyer, "system:email", "spam_report", at);
    }
    return true;
  });
}

async function stopBuyer(tx: Db, buyerId: number, actor: string, reason: string, at: Date) {
  const r = await tx.query("update buyers set opted_out_at = $2, updated_at = $2 where id = $1 and opted_out_at is null returning id", [buyerId, at]);
  if (r.rows.length) {
    await appendAudit(tx, { actor, action: "buyer.contact_preference", entityType: "buyer", entityId: buyerId, payload: { optedOut: true, reason }, at });
  }
}

/** Who a stop link is from, or null for an unknown link. Changes nothing. */
export async function readStopLink(db: Db, token: string): Promise<{ seller: string; language: string } | null> {
  return (await db.query<{ seller: string; language: string }>(
    "select s.legal_name as seller, m.language from reminder_messages m join sellers s on s.id = m.seller_id where m.stop_token = $1", [token])).rows[0] ?? null;
}

/**
 * Someone pressed "Stop reminders" in an email. The address that email went to is always stopped. The buyer is
 * stopped too when it is still their address: a stranger who got a mistyped email cannot silence the real buyer.
 */
export async function stopRemindersByLink(db: Db, token: string, at: Date): Promise<string | null> {
  return db.transaction(async (tx) => {
    const m = (await tx.query<{ buyer: number; sellerId: number; address: string; current: boolean; seller: string }>(
      `select b.id::int as buyer, m.seller_id::int as "sellerId", m.recipient as address, coalesce(lower(b.email) = lower(m.recipient), false) as current, s.legal_name as seller
         from reminder_messages m join buyers b on b.id = m.buyer_id join sellers s on s.id = m.seller_id where m.stop_token = $1 for update of b`, [token])).rows[0];
    if (!m) return null;
    await stopAddress(tx, m.sellerId, m.address, "stop_link", at);
    if (m.current) await stopBuyer(tx, m.buyer, `buyer:${m.buyer}`, "stop_link", at);
    return m.seller;
  });
}
