/**
 * M62: notices when part of the service stops, tells the operator once, and says when it works again.
 * Alerts, logs and incidents hold fixed text and times only: never a customer, key, PIN or link.
 */
import { timingSafeEqual } from "node:crypto";
import type { Hono } from "hono";
import { z } from "zod";
import { EMAIL_ADDRESS, type Db, type EmailSender, type PaymentGateway } from "@rinmukti/db";
import { emailConfig } from "./email";
import { hostingSettings } from "./hosting";
import { providerConfig } from "./providerConfig";
import { jobStates, type Job } from "./scheduler";

export type Component = "reminders" | "briefings" | "payments" | "email" | "voice" | "budget" | "backups";
type Health = "ok" | "paused" | "failing";

/** Working again for this long before we say so, so a fault that comes and goes stays one incident. */
const STEADY_MINUTES = 5;
/** Nobody watched for this long: the time before does not count towards an alert. Outside checkers may run only a few times an hour. */
const GAP_MINUTES = 60;
/** A payment the gateway has not settled one way or the other. */
export const UNCONFIRMED_MINUTES = 15;
const MAX_TRIES = 10;
const BUDGET_SHARE = 0.9;
/** One backup a day, with two hours to spare. */
export const BACKUP_HOURS = 26;

export const ABOUT: Record<Component, { title: string; means: string; first: string }> = {
  reminders: { title: "Scheduled reminders", means: "Buyers are not being reminded automatically. Nothing is lost: due reminders go out once it works again.", first: "Check that the API and its scheduler are running." },
  briefings: { title: "Daily briefings", means: "Saved daily briefings are late.", first: "Check that the API and its scheduler are running." },
  payments: { title: "Payment confirmations", means: "Some payments may have been made that Rinmukti cannot confirm yet. Nobody should be asked to pay twice.", first: "Check the payment company's status page and the API's keys." },
  email: { title: "Reminder emails", means: "The last emails were refused, or their result is unknown.", first: "Check the email provider's dashboard for a blocked key or sender." },
  voice: { title: "Phone calls", means: "The last calls were refused by the provider, or their result is unknown.", first: "Check the calling provider's console and balance." },
  budget: { title: "Provider budget", means: `At least ${BUDGET_SHARE * 100}% of a paid provider's limit is used. Paid calls or AI answers stop at the limit.`, first: "Check spending before raising a limit." },
  backups: { title: "Backups", means: `No checked backup for more than ${BACKUP_HOURS} hours. Work since the last one would be lost in a failure.`, first: "Run npm run data -- backup and read what it says." },
};

export interface MonitorOptions {
  env: NodeJS.ProcessEnv;
  gateway: PaymentGateway;
  /** Minutes between reminder runs. */
  interval: number;
  /** Absent: alerts are only written to the log. */
  send?: Notify;
}
export type Notify = (message: { key: string; subject: string; text: string }) => Promise<boolean>;

/** Emails the nominated operator. Undefined when no address or no email provider is set. */
export function operatorAlerts(env: NodeJS.ProcessEnv, email: EmailSender | undefined): Notify | undefined {
  const to = env.ALERT_EMAIL?.trim();
  if (!to) return undefined;
  if (!EMAIL_ADDRESS.test(to)) throw new Error("ALERT_EMAIL must be one email address");
  if (!email) return undefined;
  return async (m) => (await email.send({ ...m, to, fromName: "Service alerts", replyTo: to })).status === "accepted";
}

export function monitorSecret(env: NodeJS.ProcessEnv) {
  const secret = env.MONITOR_SECRET;
  if (secret && (!/^[A-Za-z0-9_-]{32,128}$/.test(secret) || secret === env.AUTH_SECRET || secret === env.SCHEDULER_SECRET)) {
    throw new Error("MONITOR_SECRET must be a separate 32–128 character URL-safe token");
  }
  return secret;
}

/** What is working now. Something switched off on purpose is paused, never failing. */
export async function checkHealth(db: Db, o: MonitorOptions): Promise<Record<Component, Health>> {
  const { timers } = hostingSettings(o.env);
  const scheduled = timers || Boolean(o.env.SCHEDULER_SECRET);
  const yes = async (sql: string, params: unknown[] = []) => Boolean((await db.query<{ yes: boolean | null }>(sql, params)).rows[0]?.yes);
  const jobs = new Map((await jobStates(db)).map((j) => [j.job, j.healthy]));
  const job = (name: Job, on: boolean): Health => (!scheduled || !on ? "paused" : jobs.get(name) ? "ok" : "failing");

  const payments = async (): Promise<Health> => !o.gateway.readPayments ? "paused" : await yes(
    `select exists (select 1 from invoice_payment_links where provider = $1 and status in ('created', 'partially_paid')
                     and unconfirmed_since < now() - make_interval(mins => $2)) as yes`, [o.gateway.name, UNCONFIRMED_MINUTES]) ? "failing" : "ok";

  // One bad address is that buyer's problem. Three in a row, with none accepted between, is ours.
  const email = async (): Promise<Health> => !emailConfig(o.env) ? "paused" : await yes(
    `select count(*) = 3 and bool_and(delivery in ('failed', 'unknown')) as yes from (
       select delivery from reminder_messages where delivery not in ('simulated', 'cancelled', 'sending') order by id desc limit 3) m`) ? "failing" : "ok";

  const config = providerConfig(o.env);
  const voice = async (): Promise<Health> => config.voice !== "twilio" ? "paused" : await yes(
    `select count(*) = 3 and bool_and(reason in ('Twilio · rejected', 'Twilio · unknown') or reason like 'Delivery uncertain%') as yes from (
       select reason from voice_calls where delivery = 'twilio' and attempted_at is not null order by attempted_at desc, id desc limit 3) v`) ? "failing" : "ok";

  const budget = async (): Promise<Health> => {
    const used = [...(config.voice === "twilio" ? ["twilio" as const] : []), ...(config.aiRoute.includes("openrouter") ? ["openrouter" as const] : []), ...(config.speech ? ["sarvam" as const] : [])];
    if (!config.paid || !used.length) return "paused";
    for (const provider of used) {
      const cap = config.budgets[provider];
      if (await yes(
        `select coalesce(sum(cost), 0) >= $2::float8 or coalesce(sum(cost) filter (where business_day = (now() at time zone 'Asia/Kolkata')::date), 0) >= $3::float8 as yes
           from (select business_day, coalesce(charged_micros, reserved_micros) as cost from provider_spend where provider = $1) s`,
        [provider, cap.totalMicros * BUDGET_SHARE, cap.dailyMicros * BUDGET_SHARE])) return "failing";
    }
    return "ok";
  };
  // Watched from the first backup on.
  const backups = async (): Promise<Health> => {
    const last = (await db.query<{ late: boolean | null }>("select max(taken_at) < now() - make_interval(hours => $1) as late from backups", [BACKUP_HOURS])).rows[0]!.late;
    return last === null ? "paused" : last ? "failing" : "ok";
  };
  const [p, e, v, b, k] = await Promise.all([payments(), email(), voice(), budget(), backups()]);
  return { reminders: job("reminders", o.env.REMINDERS_SCHEDULE !== "off"), briefings: job("briefings", true), payments: p, email: e, voice: v, budget: b, backups: k };
}

/** How long a problem must last before anyone is told. The other checks have waited already. */
function graceMinutes(component: Component, o: MonitorOptions) {
  if (component === "briefings") return 5;
  // With its own timer the server waits one interval after starting before it contacts buyers.
  if (component === "reminders") return hostingSettings(o.env).timers ? o.interval + 5 : 5;
  return 0;
}

async function record(db: Db, component: Component, health: Health, grace: number) {
  if (health === "failing") {
    await db.query(
      `insert into service_incidents as i (component, confirmed_at) values ($1, case when $2 = 0 then now() end)
       on conflict (component) where resolved_at is null do update set
         seen = i.seen + 1, last_seen_at = now(), healthy_since = null,
         opened_at = case when i.confirmed_at is null and i.last_seen_at < now() - make_interval(mins => $3) then now() else i.opened_at end,
         confirmed_at = coalesce(i.confirmed_at, case when i.last_seen_at >= now() - make_interval(mins => $3)
                                                       and i.opened_at <= now() - make_interval(mins => $2) then now() end)`,
      [component, grace, GAP_MINUTES]);
    return;
  }
  await db.query("delete from service_incidents where component = $1 and resolved_at is null and confirmed_at is null", [component]);
  await db.query(
    `update service_incidents set healthy_since = coalesce(healthy_since, now()),
       resolved_at = case when $2 = 'paused' or healthy_since <= now() - make_interval(mins => $3) then now() end,
       outcome = case when $2 = 'paused' then 'paused' when healthy_since <= now() - make_interval(mins => $3) then 'recovered' end
     where component = $1 and resolved_at is null`,
    [component, health, STEADY_MINUTES]);
}

export interface Incident {
  id: number; component: Component; openedAt: string; seen: number; acknowledgedBy: string | null; resolvedAt: string | null; outcome: string | null;
}
const COLUMNS = `id::int, component, opened_at as "openedAt", seen, acknowledged_by as "acknowledgedBy", resolved_at as "resolvedAt", outcome`;
const plain = (r: Incident): Incident => ({ ...r, openedAt: new Date(r.openedAt).toISOString(), resolvedAt: r.resolvedAt && new Date(r.resolvedAt).toISOString() });

export async function openIncidents(db: Db): Promise<Incident[]> {
  return (await db.query<Incident>(`select ${COLUMNS} from service_incidents where resolved_at is null and confirmed_at is not null order by id`)).rows.map(plain);
}

const time = (d: string) => new Date(d).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) + " IST";
const minutes = (from: string, to: string) => Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 60_000));

function alertText(i: Incident) {
  const about = ABOUT[i.component];
  return {
    key: `incident-${i.id}-alert`, subject: `Rinmukti: ${about.title} need attention (incident ${i.id})`.replace("budget need ", "budget needs "),
    text: [`Since ${time(i.openedAt)}.`, about.means, `First step: ${about.first}`, `Runbook: docs/13-incident-runbook.md, "${about.title}".`,
      `Tell others you are on it: npm run monitor -- --api <API address> --ack ${i.id} --by "<your name>"`].join("\n\n"),
  };
}
function recoveryText(i: Incident) {
  const about = ABOUT[i.component];
  const paused = i.outcome === "paused";
  return {
    key: `incident-${i.id}-recovery`, subject: `Rinmukti: ${about.title}, ${paused ? "switched off" : "working again"} (incident ${i.id})`,
    text: [paused ? "This part was switched off, so it is no longer watched." : "It has worked for at least 5 minutes.",
      `Started ${time(i.openedAt)}, ended ${time(i.resolvedAt!)}: ${minutes(i.openedAt, i.resolvedAt!)} minutes.`,
      i.acknowledgedBy ? `Handled by ${i.acknowledgedBy}.` : "Nobody acknowledged it."].join("\n\n"),
  };
}

/** Claims each notice before sending it, so two servers checking at once still send one. A failed one is tried again. */
async function notify(db: Db, send: Notify | undefined) {
  for (const [column, due, write] of [
    ["alert_sent_at", "confirmed_at is not null and resolved_at is null", alertText],
    ["recovery_sent_at", "resolved_at is not null and alert_sent_at is not null", recoveryText],
  ] as const) {
    const claimed = (await db.query<Incident>(
      `update service_incidents set ${column} = now() where ${column} is null and ${due} and alert_tries < $1 returning ${COLUMNS}`, [MAX_TRIES])).rows.map(plain);
    for (const incident of claimed) {
      const message = write(incident);
      console.warn(message.subject);
      if (send && !(await send(message).catch(() => false))) {
        await db.query(`update service_incidents set ${column} = null, alert_tries = alert_tries + 1 where id = $1`, [incident.id]);
      }
    }
  }
}

export function createMonitor(db: Db, o: MonitorOptions) {
  return async () => {
    const health = await checkHealth(db, o);
    for (const [component, state] of Object.entries(health) as Array<[Component, Health]>) await record(db, component, state, graceMinutes(component, o));
    await notify(db, o.send);
    const incidents = await openIncidents(db);
    return { ok: incidents.length === 0, health, incidents };
  };
}

/** For an independent checker on another machine. Its secret cannot start a reminder run. */
export function registerMonitor(app: Hono, db: Db, secret: string, run: ReturnType<typeof createMonitor>) {
  const expected = Buffer.from("Bearer " + secret);
  app.use("/internal/monitor/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    const provided = Buffer.from(c.req.header("Authorization") ?? "");
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return c.json({ error: "unauthorized" }, 401);
    await next();
  });
  app.post("/internal/monitor/check", async (c) => {
    const result = await run();
    return c.json(result, result.ok ? 200 : 503);
  });
  app.post("/internal/monitor/incidents/:id/ack", async (c) => {
    const id = Number(c.req.param("id"));
    const { by } = z.object({ by: z.string().trim().min(1).max(60) }).strict().parse(await c.req.json());
    if (!Number.isSafeInteger(id)) return c.json({ error: "not_found" }, 404);
    // The first person to answer keeps it, so two people do not both think it is theirs.
    const row = (await db.query<{ by: string }>(
      `update service_incidents set acknowledged_at = coalesce(acknowledged_at, now()), acknowledged_by = coalesce(acknowledged_by, $2)
        where id = $1 and resolved_at is null and confirmed_at is not null returning acknowledged_by as by`, [id, by])).rows[0];
    return row ? c.json({ acknowledgedBy: row.by }) : c.json({ error: "not_found" }, 404);
  });
}

/** What an owner should know. Email, calls and budgets are shown per business under Connections. */
export async function ownerNotices(db: Db) {
  return (await db.query<{ component: "reminders" | "briefings" | "payments"; since: Date; lastSuccess: Date | null }>(
    `select i.component, i.opened_at as since, j.last_success as "lastSuccess" from service_incidents i left join scheduler_jobs j on j.job = i.component
      where i.resolved_at is null and i.confirmed_at is not null and i.healthy_since is null and i.component in ('reminders', 'briefings', 'payments') order by i.id`)).rows
    .map((r) => ({ component: r.component, since: new Date(r.since).toISOString(), lastSuccess: r.lastSuccess && new Date(r.lastSuccess).toISOString() }));
}
export type ServiceNotice = Awaited<ReturnType<typeof ownerNotices>>[number];
