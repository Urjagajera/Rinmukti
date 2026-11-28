/**
 * Agent API server for development and demos.
 *   npm run api            (listens on all interfaces, port 8787, so a phone on the same Wi-Fi can reach it)
 * Uses DATABASE_URL when set, otherwise the local database in .local-db/.
 */
import { randomBytes } from "node:crypto";
import { networkInterfaces } from "node:os";
import { serve } from "@hono/node-server";
import { connect, migrate } from "@rinmukti/db";
import { createApp } from "./app";

const port = Number(process.env.PORT ?? 8787);
let secret = process.env.AUTH_SECRET;
if (!secret) {
  if (process.env.NODE_ENV === "production") throw new Error("AUTH_SECRET must be set in production");
  secret = randomBytes(32).toString("hex");
  console.log("AUTH_SECRET not set: using a random secret for this run (agents sign in again after a restart).");
}

const db = await connect();
await migrate(db);
const app = createApp({ db, authSecret: new TextEncoder().encode(secret) });

serve({ fetch: app.fetch, port, hostname: "0.0.0.0" }, () => {
  const lan = Object.values(networkInterfaces()).flat()
    .filter((n) => n && n.family === "IPv4" && !n.internal).map((n) => n!.address);
  console.log(`Agent API on http://localhost:${port}`);
  for (const ip of lan) console.log(`  from a phone on the same Wi-Fi: http://${ip}:${port}`);
});
