/**
 * Rinmukti API server: owner dashboard API, buyer payment pages, gateway webhooks, scheduled reminders.
 *   npm run api            (listens on all interfaces, port 8787, so a phone on the same Wi-Fi can open a payment link)
 * Uses DATABASE_URL when set, otherwise the local database in .local-db/.
 */
import { randomBytes } from "node:crypto";
import { networkInterfaces } from "node:os";
import { serve } from "@hono/node-server";
import { connect, loadDotEnv, memoryOutbox, migrate, verifyMigrations, mockGateway, razorpayGateway, runScheduledBriefings, runScheduledReminders } from "@rinmukti/db";
import { providerConfig, providerSummary } from "./providerConfig";
import { hostingSettings } from "./hosting";
import { createTwilioVoice } from "./twilioVoice";
import { createAskAi } from "./askAi";
import { createApp } from "./app";

const envFile = loadDotEnv();
if (envFile) console.log(`Settings loaded from ${envFile}`);

const providers = providerConfig(process.env);
console.log(providerSummary(providers));
const { port, publicUrl, hosted, timers } = hostingSettings(process.env);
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
    ? razorpayGateway({ keyId: RAZORPAY_KEY_ID, keySecret: RAZORPAY_KEY_SECRET, webhookSecret: RAZORPAY_WEBHOOK_SECRET })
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
const maxUploadBytes = Math.round(envNumber("MAX_UPLOAD_MB", 5) * 1_000_000);
const tokenTtl = process.env.OWNER_TOKEN_TTL || "12h";

const voice = createTwilioVoice(db, providers, process.env);
const app = createApp({ db, voice, askAi: createAskAi(db, providers, process.env), authSecret: new TextEncoder().encode(secret), gateway, publicBaseUrl, tokenTtl, maxUploadBytes });

// MSME reminders: every REMINDERS_INTERVAL_MINUTES, for every seller whose owner has signed up. Each
// seller's contact rules (Settings page) decide what may go out: hours, working days, limits per buyer,
// opt-outs, consent. With no WhatsApp/SMS provider configured, messages are only recorded (shown on the
// owner dashboard), not delivered.
async function reminderRun() {
  try {
    for (const r of await runScheduledReminders(db, new Date(), memoryOutbox(), publicBaseUrl, voice)) {
      if (r.messagesSent || r.ownerTasks) console.log(`Reminders ${r.code}: ${r.messagesSent} messages, ${r.ownerTasks} owner tasks`);
    }
  } catch (e) {
    console.error("Reminder run failed:", e);
  }
}
const reminderTimer = !timers || process.env.REMINDERS_SCHEDULE === "off" ? null : setInterval(reminderRun, intervalMinutes * 60_000);

// Owners opt in separately. Catch up after a restart, including when buyer reminders are disabled.
let briefingRun: Promise<void> | undefined;
function checkBriefings() {
  if (briefingRun) return;
  briefingRun = runScheduledBriefings(db, new Date())
    .then(({ failed }) => {
      if (failed) console.warn(`Daily briefing failed for ${failed} businesses. Retrying next minute.`);
    })
    .catch(() => console.error("Daily briefing check failed. Retrying next minute."))
    .finally(() => { briefingRun = undefined; });
}
if (timers) checkBriefings();
else console.log("In-process timers disabled. Scheduled work requires an external scheduler.");
const briefingTimer = timers ? setInterval(checkBriefings, 60_000) : undefined;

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
    if (reminderTimer) clearInterval(reminderTimer);
    clearInterval(briefingTimer);
    server.close();
    Promise.resolve(briefingRun).then(() => db.close())
      .then(() => process.exit(0))
      .catch((e) => {
        console.error(e);
        process.exit(1);
      });
  });
}
