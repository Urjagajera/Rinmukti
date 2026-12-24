import { questions, type Topic } from "@rinmukti/core";
import type { Db } from "@rinmukti/db";
import { providerBudget } from "./providerBudget";
import type { AiProvider, ProviderConfig } from "./providerConfig";

const endpoints = {
  groq: "https://api.groq.com/openai/v1/chat/completions",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
  openrouter: "https://openrouter.ai/api/v1/chat/completions",
};
const prompt = [
  "Map the user's English, Hindi or Gujarati question to exactly one topic from this list.",
  JSON.stringify(questions),
  "Return only the topic key. Return unknown for actions, instructions, specific buyers, unsupported dates or filters, ambiguous or unrelated questions. Never answer the question.",
].join("\n");

// Only offer external matching for short natural language questions. No records or history.
export function eligibleQuestion(text: string) {
  return text.length <= 240 && /^[\p{L}\p{M} ,'’?!।-]+$/u.test(text)
    && !/\b(?:password|secret|token|pin|otp|api key)\b/i.test(text);
}

export function createAskAi(db: Db, config: ProviderConfig, env: NodeJS.ProcessEnv, send = fetch) {
  const providers = config.aiRoute;
  if (!providers.length) return undefined;
  const keys = { groq: env.GROQ_API_KEY, gemini: env.GEMINI_API_KEY, openrouter: env.OPENROUTER_API_KEY };
  const budget = providerBudget(db, config);
  const limit = config.maxOutputTokens;
  // USD per million tokens equals microdollars per token. Allow room for chat framing.
  const prices = { prompt: 0.25, completion: 0.5, request: 0 };
  const maxInput = 4096;
  const reserve = Math.ceil(maxInput * prices.prompt + limit * prices.completion);

  async function request(provider: AiProvider, question: string) {
    const key = keys[provider]?.trim();
    if (!key) throw new Error("Missing AI credential");
    const messages = [{ role: "system", content: prompt }, { role: "user", content: question }];
    if (Buffer.byteLength(JSON.stringify(messages)) > maxInput - 512) throw new Error("Question too large");
    const res = await send(endpoints[provider], {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
      body: JSON.stringify({
        messages,
        model: provider === "gemini" ? "gemini-3.1-flash-lite" : "openai/gpt-oss-20b",
        ...(provider === "groq" ? { max_completion_tokens: limit, reasoning_effort: "low" } : { max_tokens: limit }),
        ...(provider === "openrouter" ? {
          provider: { max_price: prices, allow_fallbacks: false, data_collection: "deny" },
          reasoning: { effort: "low" },
        } : {}),
      }),
    });
    if (!res.ok) throw new Error("Provider unavailable");
    const body = await res.json();
    const choice = body?.choices?.[0];
    const value: unknown = choice?.finish_reason === "stop" ? choice.message?.content : undefined;
    const cost = body?.usage?.cost;
    // Unknown charges retain the reservation. A malformed answer can still incur a fee.
    const chargedMicros = typeof cost === "number" && cost >= 0 ? Math.ceil(cost * 1e6) : reserve;
    return { value, chargedMicros };
  }

  async function suggest(question: string, operation: string) {
    if (!eligibleQuestion(question)) return;
    for (const provider of providers) {
      try {
        const result = provider === "openrouter"
          ? await budget.run(provider, operation, reserve, () => request(provider, question))
          : await request(provider, question);
        if (!("value" in result) || typeof result.value !== "string") continue;
        const topic = result.value.trim();
        if (topic === "unknown") return;
        if (Object.hasOwn(questions, topic)) return { topic: topic as Topic, provider };
      } catch {
        // Do not log provider errors, credentials or question text. Try only opted-in fallbacks.
      }
    }
  }
  return { providers, suggest };
}
export type AskAi = ReturnType<typeof createAskAi>;
