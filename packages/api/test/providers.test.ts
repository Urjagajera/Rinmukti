import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { fromPglite, migrate } from "@rinmukti/db";
import { providerConfig, providerSummary } from "../src/providerConfig";
import { providerBudget } from "../src/providerBudget";

const db = fromPglite(new PGlite());
beforeAll(async () => { await migrate(db); });
beforeEach(async () => { await db.exec("delete from provider_spend"); });
afterAll(async () => { await db.close(); });
const env = {
  AI_PROVIDER: "groq", GROQ_API_KEY: "secret-value", AI_FALLBACK: "openrouter",
  OPENROUTER_API_KEY: "secret-value", ALLOW_PAID_PROVIDERS: "on",
  VOICE_PROVIDER: "twilio", TWILIO_ACCOUNT_SID: "AC" + "a".repeat(32),
  PUBLIC_BASE_URL: "https://example.org", TWILIO_ALLOWED_NUMBERS: "+919876543210",
  TWILIO_AUTH_TOKEN: "secret-value", TWILIO_FROM_NUMBER: "+12025550123",
};

it("defaults to simulated operation even when keys exist and never prints values", async () => {
  const cfg = providerConfig({ OPENROUTER_API_KEY: "secret-value" });
  expect(cfg).toMatchObject({ ai: "rules", voice: "simulated", paid: false });
  expect(await providerBudget(db, cfg).reserve("openrouter", "blocked", 1)).toBe("disabled");
  const report = providerSummary(providerConfig(env));
  expect(report).toContain("groq → openrouter");
  expect(report).toContain("$0.10/IST day, $1.00 total");
  expect(report).not.toContain("secret-value");
  expect(report).not.toContain(env.TWILIO_FROM_NUMBER);
});

it.each([
  { AI_PROVIDER: "secret-value" }, { AI_PROVIDER: "gemini" }, { GROQ_API_KEY: " " },
  { ALLOW_PAID_PROVIDERS: "off" }, { TWILIO_AUTH_TOKEN: "" }, { TWILIO_FROM_NUMBER: "123" },
  { OPENROUTER_DAILY_USD: "0.0000001" }, { TWILIO_TOTAL_USD: "-1" },
  { AI_MAX_OUTPUT_TOKENS: "0" }, { TWILIO_MAX_CALL_SECONDS: "NaN" },
])("rejects invalid configuration %#", override => {
  expect(() => providerConfig({ ...env, ...override })).toThrow(/^(?!.*secret-value).+/);
});

it("blocks duplicate and competing requests, settles once and resets only daily spend at IST midnight", async () => {
  let now = new Date("2026-12-21T18:29:59Z");
  const cfg = providerConfig({ ...env, OPENROUTER_TOTAL_USD: "0.15" });
  const worker = () => providerBudget(db, cfg, () => now);
  const a = worker();
  const b = worker();
  const attempts = await Promise.all([a.reserve("openrouter", "a", 70000), b.reserve("openrouter", "b", 70000)]);
  expect(attempts.slice().sort()).toEqual(["daily", "reserved"]);
  const id = attempts[0] === "reserved" ? "a" : "b";
  expect(await b.reserve("openrouter", id, 1)).toBe("duplicate");
  expect(await a.settle("openrouter", id, 50000)).toEqual({ overrun: false });
  await b.settle("openrouter", id, 50000);
  await expect(b.settle("openrouter", id, 0)).rejects.toThrow("conflicting");
  expect(await a.reserve("openrouter", "next", 100000)).toBe("daily");
  now = new Date("2026-12-21T18:30:00Z");
  expect(await b.reserve("openrouter", "next", 100000)).toBe("reserved");
  expect(await a.reserve("openrouter", "extra", 1)).toBe("total");
  expect(await a.reserve("twilio", id, 1)).toBe("reserved");
  expect(await a.settle("twilio", id, 3000001)).toEqual({ overrun: true });
  expect(await b.reserve("twilio", "later", 1)).toBe("total");
});

it("honors zero budgets and rejects invalid request amounts", async () => {
  const guard = providerBudget(db, providerConfig({ ...env, OPENROUTER_TOTAL_USD: "0" }));
  expect(await guard.reserve("openrouter", "zero", 1)).toBe("total");
  await expect(guard.reserve("openrouter", "free", 0)).rejects.toThrow();
  await expect(guard.settle("openrouter", "free", -1)).rejects.toThrow();
});

it("never invokes a blocked adapter or repeats a request after an uncertain response", async () => {
  const guard = providerBudget(db, providerConfig(env), () => new Date("2027-01-01T00:00:00Z"));
  let calls = 0;
  const send = async () => {
    calls++;
    return { value: "ok", chargedMicros: 50 };
  };
  expect(await guard.run("openrouter", "blocked", 100001, send)).toEqual({ status: "daily" });
  expect(calls).toBe(0);
  expect(await guard.run("openrouter", "allowed", 100000, send)).toMatchObject({ status: "completed", value: "ok" });
  await expect(guard.run("openrouter", "timeout", 99950, async () => {
    throw new Error("timeout");
  })).rejects.toThrow("timeout");
  expect(await guard.run("openrouter", "timeout", 99950, send)).toEqual({ status: "duplicate" });
  expect(await guard.run("openrouter", "retry", 1, send)).toEqual({ status: "daily" });
  expect(calls).toBe(1);
});
