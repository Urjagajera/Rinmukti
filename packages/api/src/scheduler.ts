import { randomUUID, timingSafeEqual } from "node:crypto";
import type { Hono } from "hono";
import { checkOpenPayments, memoryOutbox, refreshAllReviews, runScheduledBriefings, runScheduledReminders, sendAlerts, type AlertSender, type Db, type EmailSender, type PaymentGateway } from "@rinmukti/db";
import type { TwilioVoice } from "./twilioVoice";

export type Job = "briefings" | "reminders" | "books" | "alerts" | "reviews";
type State = "ok" | "busy" | "waiting" | "failed" | "off";
type Worker = (at: Date, renew: () => Promise<void>) => Promise<number>;

/** How often to look for books that are due. Each business's are read every few hours, see books.ts. */
const BOOKS_MINUTES = 15;
const ALERTS_MINUTES = 5;
const REVIEWS_MINUTES = 60;

// Use the database clock across replicas. Never keep a connection locked during a provider call.
export async function runJob(db: Db, job: Job, minutes: number, work: Worker): Promise<State> {
  const token = randomUUID();
  try {
    const claim = await db.query<{ last_started: Date }>(
      `update scheduler_jobs set lease_id=$2, lease_until=now()+interval '10 minutes', last_started=now()
       where job=$1 and next_due<=now() and (lease_until is null or lease_until<=now())
       returning last_started`, [job, token]);
    if (!claim.rows.length) {
      const check = await db.query<{ busy: boolean }>("select lease_id is not null as busy from scheduler_jobs where job=$1", [job]);
      if (!check.rows.length) return "failed";
      return check.rows[0]!.busy ? "busy" : "waiting";
    }
    const renew = async () => {
      const result = await db.query(
        `update scheduler_jobs set lease_until=now()+interval '10 minutes'
         where job=$1 and lease_id=$2 and lease_until>now() returning job`, [job, token]);
      if (!result.rows.length) throw new Error("Scheduler lease expired");
    };
    let success = false;
    try {
      success = (await work(claim.rows[0]!.last_started, renew)) === 0;
    } catch {
      // Leave provider errors and customer data out of the database, response and logs.
    }
    const done = await db.query(
      `update scheduler_jobs set lease_id=null, lease_until=null, last_finished=now(),
       last_success=case when $3 then now() else last_success end,
       failures=case when $3 then 0 else failures+1 end,
       next_due=date_trunc('minute',last_started)+$4::double precision*interval '1 minute'
       where job=$1 and lease_id=$2 and lease_until>now() returning job`,
      [job, token, success, success ? minutes : 1]);
    return done.rows.length && success ? "ok" : "failed";
  } catch {
    return "failed"; // A lost connection leaves a bounded lease for crash recovery.
  }
}

export function createScheduler(db: Db, baseUrl: string, voice: TwilioVoice | undefined, interval: number, reminders: boolean, email?: EmailSender, gateway?: PaymentGateway, books?: (renew: () => Promise<void>) => Promise<number>, alerts?: AlertSender) {
  const briefings = () => runJob(db, "briefings", 1, async (at, renew) =>
    (await runScheduledBriefings(db, at, renew)).failed);
  const reminderRun = () => runJob(db, "reminders", interval, async (at, renew) => {
    let failures = 0;
    if (gateway) await checkOpenPayments(db, gateway, renew);
    await runScheduledReminders(db, at, memoryOutbox(), baseUrl, voice, {
      beforeSeller: renew, onFailure: () => { failures++; },
    }, email);
    return failures;
  });
  return async (includeReminders = true) => {
    // Books before reminders: a payment already in the books must not be chased.
    if (books) await runJob(db, "books", BOOKS_MINUTES, async (_, renew) => books(renew));
    const [briefingState, reminderState] = await Promise.all([
      briefings(), reminders && includeReminders ? reminderRun() : "off" as const,
    ]);
    // On its own: one that fails stops no reminder, briefing or alert. Turned off by moving its next_due far ahead.
    await runJob(db, "reviews", REVIEWS_MINUTES, (at, renew) => refreshAllReviews(db, at, renew));
    // Last, so an alert is about what the runs above left. One that cannot be sent never fails the others.
    if (alerts) await runJob(db, "alerts", ALERTS_MINUTES, (at, renew) => sendAlerts(db, at, alerts, renew));
    const ok = briefingState !== "failed" && reminderState !== "failed";
    if (!ok) console.warn("Scheduled execution failed", { briefings: briefingState, reminders: reminderState });
    return { ok, briefings: briefingState, reminders: reminderState };
  };
}

export function registerScheduler(app: Hono, secret: string, tick: ReturnType<typeof createScheduler>) {
  const expected = Buffer.from("Bearer " + secret);
  app.post("/internal/scheduler/tick", async c => {
    c.header("Cache-Control", "no-store");
    const provided = Buffer.from(c.req.header("Authorization") ?? "");
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      return c.json({ error: "unauthorized" }, 401);
    }
    const result = await tick();
    return c.json(result, result.ok ? 200 : 503);
  });
}

/** Allow two missed minute ticks for cold starts. Use the DB clock like runJob. */
export async function jobStates(db: Db) {
  return (await db.query<{ job: Job; healthy: boolean }>(
    `select job, last_success is not null and failures = 0 and next_due >= now() - interval '2 minutes'
       and (lease_until is null or lease_until > now()) as healthy from scheduler_jobs`)).rows;
}

/** A fresh installation must complete each enabled job before reporting healthy. */
export async function schedulerHealthy(db: Db, reminders: boolean): Promise<boolean> {
  const states = new Map((await jobStates(db)).map((j) => [j.job, j.healthy]));
  return Boolean(states.get("briefings") && (!reminders || states.get("reminders")));
}
