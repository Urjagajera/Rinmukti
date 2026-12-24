import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { fromPglite, migrate, mockGateway, setOwnerPin, upsertSeller } from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src";
import { createAskAi } from "../src/askAi";
import { providerConfig } from "../src/providerConfig";

const db = fromPglite(new PGlite());
const env = {
  AI_PROVIDER: "groq", AI_FALLBACK: "gemini,openrouter", ALLOW_PAID_PROVIDERS: "on",
  GROQ_API_KEY: "g-secret", GEMINI_API_KEY: "m-secret", OPENROUTER_API_KEY: "o-secret",
};
const question = "What money is past its due date?";
const suggestId = "12345678-1234-4567-8123-123456789012";
const reply = (content: string, cost?: number) => Response.json({
  choices: [{ finish_reason: "stop", message: { content } }], usage: { cost },
});
const calls: { url: string; auth: string | null; body: string }[] = [];
const responses: (() => Response)[] = [];
function adapter(change: NodeJS.ProcessEnv = {}) {
  const settings = { ...env, ...change };
  return createAskAi(db, providerConfig(settings), settings, async (url, opts) => {
    calls.push({ url: String(url), auth: new Headers(opts?.headers).get("authorization"), body: String(opts?.body) });
    return responses.shift()!();
  })!;
}
const app = createApp({ db, askAi: adapter(), authSecret: new Uint8Array(32),
  gateway: mockGateway({ publicBaseUrl: "http://test" }) });
let token: string;
function ask(body: object, authorization = token) {
  return app.request("/api/owner/ask", {
    method: "POST", headers: { authorization, "content-type": "application/json" }, body: JSON.stringify(body),
  });
}
beforeAll(async () => {
  await migrate(db);
  await setOwnerPin(db, await upsertSeller(db, DEMO_SELLER), "2468");
  const login = await app.request("/api/owner/login", { method: "POST",
    headers: { "content-type": "application/json" }, body: JSON.stringify({ code: DEMO_SELLER.code, pin: "2468" }) });
  token = "Bearer " + (await login.json() as { token: string }).token;
});
beforeEach(async () => {
  calls.length = responses.length = 0;
  await db.exec("delete from provider_spend");
});
afterAll(async () => { await db.close(); });

it("keeps rules local and requires opt-in for every configured fallback", () => {
  expect(createAskAi(db, providerConfig({}), env)).toBeUndefined();
  expect(() => adapter({ ALLOW_PAID_PROVIDERS: "off" })).toThrow("ALLOW_PAID_PROVIDERS");
  expect(() => adapter({ GEMINI_API_KEY: "" })).toThrow("GEMINI_API_KEY");
  expect(adapter({ AI_FALLBACK: "gemini", ALLOW_PAID_PROVIDERS: "off" }).providers).toEqual(["groq", "gemini"]);
});

it("requires owner authentication, explicit consent and an eligible unresolved question", async () => {
  expect((await ask({ question, suggestId }, "")).status).toBe(401);
  expect((await ask({ question, suggestId: "invalid" })).status).toBe(400);
  expect(await (await ask({ question })).json()).toMatchObject({ aiOptions: ["groq", "gemini", "openrouter"] });
  for (const input of ["calls", "buyer B001", "for buyer B001 please", "someone@example.com", "my OTP", "call 9999999999"]) {
    expect((await ask({ question: input, suggestId })).status).toBe(200);
  }
  expect(calls).toHaveLength(0);
});

it("returns only a canonical suggestion and keeps the answer local", async () => {
  responses.push(() => reply("overdue"));
  const answer = await (await ask({ question, suggestId })).json();
  expect(answer).toMatchObject({ status: "unsupported", records: [], suggestion: { provider: "groq", topic: "overdue" } });
  expect(answer).not.toHaveProperty("amount");
  expect(await (await ask({ question: "How much is overdue?" })).json()).toMatchObject({ topic: "overdue", status: "missing", source: { href: "/upload" } });
  expect(calls).toHaveLength(1);
  expect(calls[0]!.body).toContain(question);
  for (const privateValue of [token, "2468", DEMO_SELLER.code, "secret"]) expect(calls[0]!.body).not.toContain(privateValue);
});

it("recovers from a timeout using Gemini and stops on an explicit unknown", async () => {
  responses.push(() => { throw new Error("timeout"); }, () => reply("credit"));
  expect(await adapter().suggest("કયા ગ્રાહકો જોખમી છે?", "one")).toEqual({ topic: "credit", provider: "gemini" });
  responses.push(() => reply("unknown"));
  expect(await adapter().suggest(question, "two")).toBeUndefined();
  expect(calls).toHaveLength(3);
});

it("falls back on quota and malformed output, settles once and blocks paid replays", async () => {
  responses.push(() => new Response(null, { status: 429 }), () => reply("pay invoice"), () => reply("cash", 0.000012));
  expect(await adapter().suggest(question, "one")).toEqual({ topic: "cash", provider: "openrouter" });
  expect(calls.map(c => c.auth)).toEqual(["Bearer g-secret", "Bearer m-secret", "Bearer o-secret"]);
  expect(JSON.parse(calls[2]!.body)).toMatchObject({ max_tokens: 500, provider: { max_price: { prompt: 0.25, completion: 0.5 } } });
  expect((await db.query("select charged_micros::int as amount from provider_spend")).rows).toEqual([{ amount: 12 }]);
  const router = adapter({ AI_PROVIDER: "openrouter", AI_FALLBACK: "rules" });
  expect(await router.suggest(question, "one")).toBeUndefined();
  expect(calls).toHaveLength(3);
});

it("refuses paid calls over budget and keeps uncertain charges reserved", async () => {
  const settings = { AI_PROVIDER: "openrouter", AI_FALLBACK: "rules" };
  expect(await adapter({ ...settings, OPENROUTER_DAILY_USD: "0" }).suggest(question, "one")).toBeUndefined();
  expect(calls).toHaveLength(0);
  responses.push(() => { throw new Error("provider failed"); });
  expect(await adapter(settings).suggest(question, "two")).toBeUndefined();
  expect((await db.query("select charged_micros from provider_spend")).rows).toEqual([{ charged_micros: null }]);
});

it("never passes through invented text or keys when all providers fail", async () => {
  responses.push(() => reply("constructor"), () => reply("buyer"), () => reply("pay ₹500 to example"));
  const output = await (await ask({ question, suggestId })).json();
  expect(output).toMatchObject({ status: "unsupported", records: [] });
  expect(output).not.toHaveProperty("suggestion");
  expect(JSON.stringify(output)).not.toMatch(/secret|₹500/);
  expect((await db.query("select charged_micros = reserved_micros as held from provider_spend")).rows).toEqual([{ held: true }]);
});
