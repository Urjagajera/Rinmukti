// Two isolated fictional sellers for scripts/finale_browser.py. No .env, timers or external providers.
import { PGlite } from "@electric-sql/pglite";
import { serve } from "@hono/node-server";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { fromPglite, migrate, mockGateway } from "@rinmukti/db";
import { createApp } from "../../src/app";
import { buildDemoStory } from "../../src/demoStory";
import { buildTradeStory } from "../../src/tradeStory";

const [, , file, portText] = process.argv;
const port = Number(portText);
if (!file || !port) throw new Error("Start with scripts/finale_browser.py");
const publicBaseUrl = "http://127.0.0.1:" + port;
const db = fromPglite(new PGlite());
await migrate(db);
const now = new Date();
const sample = await buildDemoStory(db, now, publicBaseUrl);
const trade = await buildTradeStory(db, now);
writeFileSync(file, JSON.stringify({ sample, order: trade.order }), { mode: 0o600, flag: "wx" });
const app = createApp({ db, now: () => now, env: {}, authSecret: randomBytes(32), publicBaseUrl, gateway: mockGateway({ publicBaseUrl }) });
serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
