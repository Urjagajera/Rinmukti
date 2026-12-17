/**
 * Agent API server for development and demos.
 *   npm run api            (listens on all interfaces, port 8787, so a phone on the same Wi-Fi can reach it)
 * Uses DATABASE_URL when set, otherwise the local database in .local-db/.
 */
import { randomBytes } from "node:crypto";
import { networkInterfaces } from "node:os";
import { serve } from "@hono/node-server";
import { checkPromises, connect, loadDotEnv, memoryOutbox, migrate, mockGateway, razorpayGateway, runScheduledReminders } from "@rinmukti/db";
import { createApp } from "./app";

const envFile = loadDotEnv();
if (envFile) console.log(`Settings loaded from ${envFile}`);

const port = Number(process.env.PORT ?? 8787);
let secret = process.env.AUTH_SECRET;
if (!secret) {
  if (process.env.NODE_ENV === "production") throw new Error("AUTH_SECRET must be set in production");
  secret = randomBytes(32).toString("hex");
  console.log("AUTH_SECRET not set: using a random secret for this run (agents sign in again after a restart).");
}

const lanIps = Object.values(networkInterfaces())
  .flat()
  .filter((n) => n && n.family === "IPv4" && !n.internal)
  .map((n) => n!.address);
const publicBaseUrl = process.env.PUBLIC_BASE_URL ?? `http://${lanIps[0] ?? "localhost"}:${port}`;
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
await migrate(db);
const app = createApp({ db, authSecret: new TextEncoder().encode(secret), gateway, publicBaseUrl });

// Settle promises to pay: kept ones close, missed ones (date + grace passed) raise escalations.
async function promiseCheck() {
  try {
    const r = await checkPromises(db);
    if (r.kept || r.broken) console.log(`Promise check: ${r.kept} kept, ${r.broken} missed, ${r.escalations} escalations raised`);
  } catch (e) {
    console.error("Promise check failed:", e);
  }
}
await promiseCheck();
const promiseTimer = setInterval(promiseCheck, 10 * 60_000);

// MSME reminders: every 15 minutes, for every seller whose owner has signed up. The contact rules decide
// what may go out (hours, working days, one message a day per buyer, opt-outs, consent). With no
// WhatsApp/SMS provider configured, messages are only recorded (shown on the owner dashboard), not delivered.
async function reminderRun() {
  try {
    for (const r of await runScheduledReminders(db, new Date(), memoryOutbox(), publicBaseUrl)) {
      if (r.messagesSent || r.ownerTasks) console.log(`Reminders ${r.code}: ${r.messagesSent} messages, ${r.ownerTasks} owner tasks`);
    }
  } catch (e) {
    console.error("Reminder run failed:", e);
  }
}
const reminderTimer = process.env.REMINDERS_SCHEDULE === "off" ? null : setInterval(reminderRun, 15 * 60_000);

const server = serve({ fetch: app.fetch, port, hostname: "0.0.0.0" }, () => {
  console.log(`Agent API on http://localhost:${port}`);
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
    clearInterval(promiseTimer);
    if (reminderTimer) clearInterval(reminderTimer);
    server.close();
    db.close()
      .then(() => process.exit(0))
      .catch((e) => {
        console.error(e);
        process.exit(1);
      });
  });
}
