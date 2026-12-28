/**
 * Rinmukti API server: owner dashboard API, buyer payment pages, gateway webhooks, scheduled reminders.
 *   npm run api            (listens on all interfaces, port 8787, so a phone on the same Wi-Fi can open a payment link)
 * Uses DATABASE_URL when set, otherwise the local database in .local-db/.
 */
import { randomBytes } from "node:crypto";
import { networkInterfaces } from "node:os";
import { serve } from "@hono/node-server";
import { connect, loadDotEnv, migrate, verifyMigrations, mockGateway, razorpayGateway } from "@rinmukti/db";
import { providerConfig, providerSummary } from "./providerConfig";
import { hostingSettings } from "./hosting";
import { createTwilioVoice } from "./twilioVoice";
import { readDueBooks, zohoBooks, zohoConfig } from "./books";
import { createAskAi } from "./askAi";
import { createSpeech } from "./sarvam";
import { createEmailSender, emailConfig } from "./email";
import { createMonitor, monitorSecret, operatorAlerts } from "./monitor";
import { createScheduler } from "./scheduler";
import { webPush } from "./push";
import { createApp } from "./app";

const envFile = loadDotEnv();
if (envFile) console.log(`Settings loaded from ${envFile}`);

const providers = providerConfig(process.env);
console.log(providerSummary(providers));
const { port, publicUrl, hosted, timers, registration } = hostingSettings(process.env);
let secret = process.env.AUTH_SECRET;
if (!secret) {
  if (process.env.NODE_ENV === "production") throw new Error("AUTH_SECRET must be set in production");
  secret = randomBytes(32).toString("hex");
  console.log("AUTH_SECRET not set: using a random secret for this run (owners sign in again after a restart).");
}

const lanIps = Object.values(networkInterfaces())
  .flat()
  .filter((n) => n && n.family === "IPv4" && !n.internal)
  .map((n) => n!.address);
const publicBaseUrl = publicUrl || `http://${lanIps[0] ?? "localhost"}:${port}`;
const { RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET } = process.env;
const gateway =
  RAZORPAY_KEY_ID && RAZORPAY_KEY_SECRET && RAZORPAY_WEBHOOK_SECRET
    ? razorpayGateway({ keyId: RAZORPAY_KEY_ID, keySecret: RAZORPAY_KEY_SECRET, webhookSecret: RAZORPAY_WEBHOOK_SECRET, publicBaseUrl })
    : mockGateway({ publicBaseUrl });
console.log(
  gateway.name === "razorpay"
    ? `Payments: Razorpay (${RAZORPAY_KEY_ID!.startsWith("rzp_test_") ? "test mode" : "LIVE KEYS"}). Webhook URL: <public https URL>/webhooks/razorpay`
    : `Payments: built-in mock gateway (no account needed). Checkout pages at ${publicBaseUrl}/pay/mock/...`,
);

const db = await connect();
if (hosted) await verifyMigrations(db);
else await migrate(db);
/** A positive number from the environment, or the fallback (with a warning when the value is not usable). */
function envNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) return n;
  console.warn(`${name}=${raw} is not a positive number: using ${fallback}`);
  return fallback;
}
const intervalMinutes = envNumber("REMINDERS_INTERVAL_MINUTES", 15);
const maxUploadBytes = Math.round(envNumber("MAX_UPLOAD_MB", 4) * 1_000_000);
const tokenTtl = process.env.OWNER_TOKEN_TTL || "12h";

const voice = createTwilioVoice(db, providers, process.env);
const reminders = process.env.REMINDERS_SCHEDULE !== "off";
const email = createEmailSender(process.env);
const emailWebhookSecret = emailConfig(process.env)?.webhookSecret ?? undefined;
console.log(email ? "Email: Resend, for businesses that turn it on" : "Email: off, reminders are only recorded");
const zohoSettings = zohoConfig(process.env);
const zoho = zohoSettings && zohoBooks(zohoSettings, new TextEncoder().encode(secret));
if (zoho && !process.env.AUTH_SECRET) console.warn("AUTH_SECRET is not set, so a Zoho Books connection stops working after a restart.");
const alerts = webPush(new TextEncoder().encode(secret), publicBaseUrl.startsWith("https://") ? publicBaseUrl : "https://localhost");
const jobs = createScheduler(db, publicBaseUrl, voice, intervalMinutes, reminders, email, gateway, zoho && ((renew) => readDueBooks(db, zoho, new Date(), renew)), alerts);
const tick: typeof jobs = async (includeReminders) => {
  const result = await jobs(includeReminders);
  if (!timers) await watch(); // Cloud Run may sleep between requests, so the external tick also checks
  return result;
};
const scheduler = process.env.SCHEDULER_SECRET ? { secret: process.env.SCHEDULER_SECRET, tick, reminders } : undefined;
const monitor = createMonitor(db, { env: process.env, gateway, interval: intervalMinutes, send: operatorAlerts(process.env, email) });
const watchSecret = monitorSecret(process.env);
/** Kept apart from the jobs it watches: one that is stuck cannot stop it. */
const watch = () => monitor().catch(() => console.error("Monitoring could not finish. Check the database connection."));
const app = createApp({ monitor: watchSecret ? { secret: watchSecret, run: monitor } : undefined, db, env: process.env, email, emailWebhookSecret, registration, scheduler, voice, zoho, alerts, askAi: createAskAi(db, providers, process.env), speech: createSpeech(db, providers, process.env), authSecret: new TextEncoder().encode(secret), gateway, publicBaseUrl, tokenTtl, maxUploadBytes });

// Keep the local startup grace period before contacting buyers.
const firstReminder = Date.now() + intervalMinutes * 60_000;
const active = new Set<Promise<unknown>>();
function checkSchedule() {
  const run = tick(Date.now() >= firstReminder);
  active.add(run);
  void run.finally(() => active.delete(run));
}
if (timers) checkSchedule();
else console.log(scheduler ? "External scheduler enabled" : "Scheduled work disabled");
const timer = timers ? setInterval(checkSchedule, 60_000) : undefined;
const watchTimer = timers ? setInterval(() => {
  const run = watch();
  active.add(run);
  void run.finally(() => active.delete(run));
}, 60_000) : undefined;

const server = serve({ fetch: app.fetch, port, hostname: "0.0.0.0" }, () => {
  console.log(`Rinmukti API on http://localhost:${port}`);
  for (const ip of lanIps) console.log(`  from a phone on the same Wi-Fi: http://${ip}:${port}`);
});

// Close the database cleanly on Ctrl+C or a normal stop. The local database (PGlite) can be left
// unreadable if the process dies in the middle of a write, so never force-kill a running API.
let stopping = false;
for (const signal of ["SIGINT", "SIGTERM", "SIGBREAK"] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    console.log("Stopping: closing the database…");
    clearInterval(timer);
    clearInterval(watchTimer);
    server.close(() => {
      Promise.allSettled(active).then(() => db.close())
        .then(() => process.exit(0))
        .catch(() => process.exit(1));
    });
  });
}
