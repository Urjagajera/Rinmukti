/**
 * M45: what is really connected, for the owner's Settings. Read-only.
 * Messages are fixed text: never a key, phone number, address, connection string or an error from a provider.
 */
import type { Db } from "@rinmukti/db";
import { emailConfig } from "./email";
import { hostingSettings } from "./hosting";
import { UNCONFIRMED_MINUTES } from "./monitor";
import { providerConfig } from "./providerConfig";
import { schedulerHealthy } from "./scheduler";

/**
 * simulated  - nothing leaves Rinmukti
 * configured - set up, and a real event from the provider has been recorded
 * unverified - set up, but nothing has come back from the provider yet
 * disabled   - switched off
 * failing    - set up wrongly, or stopped working
 */
export type IntegrationState = "simulated" | "configured" | "unverified" | "disabled" | "failing";
export interface Integration {
  area: "payments" | "email" | "whatsapp" | "voice" | "ai" | "speech" | "schedule";
  state: IntegrationState;
  detail: string;
  /** When the last real event was recorded. */
  lastSeen: string | null;
  /** What the owner can safely do while it is not working. */
  next: string | null;
}

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);

export async function integrationStatus(db: Db, sellerId: number, env: NodeJS.ProcessEnv): Promise<Integration[]> {
  const row = (area: Integration["area"], state: IntegrationState, detail: string, lastSeen: string | null = null, next: string | null = null): Integration =>
    ({ area, state, detail, lastSeen, next });
  const last = async (sql: string) => iso((await db.query<{ at: Date | null }>(sql, [sellerId])).rows[0]?.at);

  const payments = async () => {
    const keys = [env.RAZORPAY_KEY_ID, env.RAZORPAY_KEY_SECRET, env.RAZORPAY_WEBHOOK_SECRET].map((k) => Boolean(k?.trim()));
    if (!keys.some(Boolean)) return row("payments", "simulated", "Buyers see a practice checkout. No money moves.");
    if (!keys.every(Boolean)) return row("payments", "failing", "Razorpay is only partly set up, so buyers still see the practice checkout.");
    const seen = await last(
      `select max(g.confirmed_at) as at from invoice_gateway_payments g join buyers b on b.id = g.buyer_id
        where b.seller_id = $1 and g.provider = 'razorpay'`);
    const mode = env.RAZORPAY_KEY_ID!.startsWith("rzp_test_") ? "Razorpay test mode. No real money moves." : "Razorpay live mode.";
    const waiting = (await db.query<{ n: number }>(
      `select count(*)::int as n from invoice_payment_links where seller_id = $1 and provider = 'razorpay' and status in ('created', 'partially_paid')
          and unconfirmed_since < now() - make_interval(mins => $2)`, [sellerId, UNCONFIRMED_MINUTES])).rows[0]!.n;
    if (waiting) return row("payments", "failing", `${mode} Some payments could not be confirmed yet. We keep asking Razorpay.`, seen,
      "If a buyer says they paid, ask for the payment reference. Do not ask them to pay again.");
    return seen
      ? row("payments", "configured", `${mode} A payment confirmation has been received.`, seen)
      : row("payments", "unverified", `${mode} No payment confirmation has been received yet.`);
  };

  const email = async () => {
    let config: ReturnType<typeof emailConfig>;
    try {
      config = emailConfig(env);
    } catch {
      return row("email", "failing", "The server settings for email are incomplete. Whoever runs the server can check them with: npm run providers:check");
    }
    if (!config) return row("email", "simulated", "Reminders are recorded here but not emailed.");
    const r = (await db.query<{ on: boolean; delivered: Date | null; last: string | null }>(
      `select s.email_reminders as on,
              (select max(delivery_at) from reminder_messages m where m.seller_id = s.id and m.provider = 'resend' and m.delivery = 'delivered') as delivered,
              (select delivery from reminder_messages m where m.seller_id = s.id and m.provider = 'resend' and m.delivery not in ('sending', 'cancelled')
                order by m.id desc limit 1) as last
         from sellers s where s.id = $1`, [sellerId])).rows[0]!;
    const who = config.everyone ? "" : " Only approved test addresses can receive them.";
    if (!r.on) return row("email", "disabled", `Email is available but switched off for your business.${who}`);
    if (r.last === "failed") return row("email", "failing", "The email service refused the last reminder, so it was not sent.", iso(r.delivered),
      "Open Payments and reminders to see who was missed, and call them if it is urgent.");
    return r.delivered
      ? row("email", "configured", `Reminder emails are reaching buyers' mail servers.${who}`, iso(r.delivered))
      : row("email", "unverified", `Switched on. No email has been confirmed as delivered yet.${who}`);
  };

  const providers = async () => {
    let config: ReturnType<typeof providerConfig>;
    try {
      config = providerConfig(env);
    } catch {
      const detail = "The server settings are incomplete. Whoever runs the server can check them with: npm run providers:check";
      return [row("voice", "failing", detail), row("ai", "failing", detail), row("speech", "failing", detail)];
    }
    let voice = row("voice", "simulated", "Calls are practice calls in the browser. Nobody's phone rings.");
    if (config.voice === "twilio") {
      const seen = await last(
        `select max(v.attempted_at) as at from voice_calls v join invoices i on i.id = v.invoice_id
          where i.seller_id = $1 and v.delivery = 'twilio' and v.state = 'closed' and v.twilio_sid is not null
            and v.reason = 'Twilio · completed'`); // busy, failed and unanswered calls are closed too
      voice = seen
        ? row("voice", "configured", "Twilio can call approved numbers. A call has been completed.", seen)
        : row("voice", "unverified", "Twilio is set up for approved numbers. No call has been completed yet.");
    }
    const names = { groq: "Groq", gemini: "Gemini", openrouter: "OpenRouter" };
    const ai = config.aiRoute.length
      ? row("ai", "unverified", `${config.aiRoute.map((p) => names[p]).join(", then ")} may suggest which question you meant, only when you ask. Rinmukti does not check these accounts.`)
      : row("ai", "disabled", "Ask Rinmukti answers from its own rules. Nothing is sent to an AI service.");
    if (!config.speech) return [voice, ai, row("speech", "disabled", "Type your questions to Ask Rinmukti. Nothing is sent to a speech service.")];
    // Reservations have no time, so there is no "last seen": an answered request is one with a settled charge.
    const heard = (await db.query("select 1 from provider_spend where provider = 'sarvam' and charged_micros is not null and request_id like $1 limit 1", [`ask:${sellerId}:%`])).rows.length;
    return [voice, ai, heard ? row("speech", "configured", "Sarvam turns spoken questions into text and Hindi or Gujarati ones into English. It never gets your records.")
      : row("speech", "unverified", "Sarvam is set up for spoken questions. None has been asked yet.")];
  };

  const schedule = async () => {
    let on = false;
    try {
      on = Boolean(env.SCHEDULER_SECRET) || hostingSettings(env).timers;
    } catch {
      return row("schedule", "failing", "The server settings for scheduled work are not valid.");
    }
    if (!on) return row("schedule", "disabled", "Reminders and briefings go out only when you press the button.");
    const reminders = env.REMINDERS_SCHEDULE !== "off";
    const what = reminders ? "Reminders and daily briefings" : "Scheduled reminders are switched off. Daily briefings";
    const seen = iso((await db.query<{ at: Date | null }>(
      "select min(last_success) as at from scheduler_jobs where (job = 'briefings' or $1::boolean) having count(*) = count(last_success)", [reminders],
    )).rows[0]?.at);
    if (await schedulerHealthy(db, reminders)) return row("schedule", "configured", `${what} are running on time.`, seen);
    return seen
      ? row("schedule", "failing", `${what} are late, or the last run failed.`, seen,
        "Due reminders are kept and go out when it works again. If a bill is urgent, call the buyer.")
      : row("schedule", "unverified", `${what} are set up, but have not all finished a first run.`);
  };

  const [pay, mail, [voice, ai, speech], time] = await Promise.all([payments(), email(), providers(), schedule()]);
  return [
    pay,
    mail,
    row("whatsapp", "simulated", "Reminders are recorded here but not delivered. You can still send one yourself from Calls."),
    voice!, time, ai!, speech!,
  ];
}
