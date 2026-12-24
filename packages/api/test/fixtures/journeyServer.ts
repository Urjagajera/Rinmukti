// Standalone browser test only. Never open the application's persistent database or real gateway.
import { PGlite } from "@electric-sql/pglite";
import { serve } from "@hono/node-server";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fromPglite, migrate, upsertSeller, setOwnerPin, mockGateway } from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { providerConfig } from "../../src/providerConfig";
import { createTwilioVoice } from "../../src/twilioVoice";
import { createAskAi } from "../../src/askAi";
import { createApp } from "../../src/app";

const [clock, portText] = process.argv.slice(2);
if (!clock || !portText) throw new Error("Run through scripts/collections_browser.py");
const port = Number(portText);
const publicBaseUrl = `http://127.0.0.1:${port}`;
const db = fromPglite(new PGlite());
await migrate(db);
await setOwnerPin(db, await upsertSeller(db, DEMO_SELLER), "2468");
const fixture = { AI_PROVIDER: "groq", GROQ_API_KEY: "fixture" };
const voiceFixture = {
  VOICE_PROVIDER: "twilio", TWILIO_SPEECH: "on", ALLOW_PAID_PROVIDERS: "on", TWILIO_ACCOUNT_SID: "AC" + "a".repeat(32),
  TWILIO_AUTH_TOKEN: "fixture", TWILIO_FROM_NUMBER: "+12025550123", TWILIO_ALLOWED_NUMBERS: "+919876543210",
  PUBLIC_BASE_URL: "https://example.invalid",
};
const app = createApp({
  voice: createTwilioVoice(db, providerConfig(voiceFixture), voiceFixture, async () => ({ sid: "CA" + "b".repeat(32) })),
  askAi: createAskAi(db, providerConfig(fixture), fixture, async () =>
    Response.json({ choices: [{ finish_reason: "stop", message: { content: "overdue" } }] })),
  db,
  authSecret: randomBytes(32),
  publicBaseUrl,
  gateway: mockGateway({ publicBaseUrl }),
  now: () => new Date(readFileSync(clock, "utf8") + "T11:00:00+05:30"),
});
serve({ fetch: app.fetch, hostname: "127.0.0.1", port });
