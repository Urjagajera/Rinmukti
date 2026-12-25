/**
 * M45: what is really connected, for the owner's Settings. Read-only.
 * Messages are fixed text: never a key, phone number, address, connection string or an error from a provider.
 */
import type { Db } from "@rinmukti/db";
import { hostingSettings } from "./hosting";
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
  area: "payments" | "whatsapp" | "voice" | "ai" | "schedule";
  state: IntegrationState;
  detail: string;
  /** When the last real event was recorded. */
  lastSeen: string | null;
}

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);

export async function integrationStatus(db: Db, sellerId: number, env: NodeJS.ProcessEnv): Promise<Integration[]> {
  const row = (area: Integration["area"], state: IntegrationState, detail: string, lastSeen: string | null = null): Integration =>
    ({ area, state, detail, lastSeen });
  const last = async (sql: string) => iso((await db.query<{ at: Date | null }>(sql, [sellerId])).rows[0]?.at);

  const payments = async () => {
    const keys = [env.RAZORPAY_KEY_ID, env.RAZORPAY_KEY_SECRET, env.RAZORPAY_WEBHOOK_SECRET].map((k) => Boolean(k?.trim()));
    if (!keys.some(Boolean)) return row("payments", "simulated", "Buyers see a practice checkout. No money moves.");
    if (!keys.every(Boolean)) return row("payments", "failing", "Razorpay is only partly set up, so buyers still see the practice checkout.");
    const seen = await last(
      `select max(g.confirmed_at) as at from invoice_gateway_payments g join buyers b on b.id = g.buyer_id
        where b.seller_id = $1 and g.provider = 'razorpay'`);
    const mode = env.RAZORPAY_KEY_ID!.startsWith("rzp_test_") ? "Razorpay test mode. No real money moves." : "Razorpay live mode.";
    return seen
      ? row("payments", "configured", `${mode} A payment confirmation has been received.`, seen)
      : row("payments", "unverified", `${mode} No payment confirmation has been received yet.`);
  };

  const providers = async () => {
    let config: ReturnType<typeof providerConfig>;
    try {
      config = providerConfig(env);
    } catch {
      const detail = "The server settings are incomplete. Whoever runs the server can check them with: npm run providers:check";
      return [row("voice", "failing", detail), row("ai", "failing", detail)];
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
    return [voice, ai];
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
      ? row("schedule", "failing", `${what} are late, or the last run failed.`, seen)
      : row("schedule", "unverified", `${what} are set up, but have not all finished a first run.`);
  };

  const [pay, [voice, ai], time] = await Promise.all([payments(), providers(), schedule()]);
  return [
    pay,
    row("whatsapp", "simulated", "Reminders are recorded here but not delivered. You can still send one yourself from Calls."),
    voice!, time, ai!,
  ];
}
