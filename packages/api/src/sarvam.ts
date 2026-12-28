/**
 * M87: Sarvam turns a spoken question into text, and a question in an Indian language into English so the rules can match it.
 * It gets the recording or the question and nothing else: no records, names of buyers or answers.
 * https://docs.sarvam.ai/api-reference/speech-to-text/transcribe
 */
import type { Lang } from "@rinmukti/core";
import type { Db } from "@rinmukti/db";
import { providerBudget } from "./providerBudget";
import type { ProviderConfig } from "./providerConfig";

const LOCALE: Record<Lang, string> = { en: "en-IN", hi: "hi-IN", gu: "gu-IN" };
/** The longest recording Sarvam takes in one request is 30 seconds. The page stops at 25. */
export const MAX_AUDIO = 1_500_000;
// Millionths of a dollar, rounded up with GST: 30 seconds at ₹0.49 a minute, and one character at ₹2 per 1,000.
const SPEECH_COST = 4_000, CHARACTER_COST = 30;
const PER_BUSINESS_PER_DAY = 60;

/** What a recording is by its first bytes. Browsers record WebM (Chrome, Firefox) or MP4 (Safari). */
export function audioType(b: Buffer): string | null {
  if (b.subarray(0, 4).toString("hex") === "1a45dfa3") return "audio/webm";
  if (b.subarray(4, 8).toString() === "ftyp") return "audio/mp4";
  if (b.subarray(0, 4).toString() === "OggS") return "audio/ogg";
  return b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WAVE" ? "audio/wav" : null;
}

export function createSpeech(db: Db, config: ProviderConfig, env: NodeJS.ProcessEnv, send = fetch) {
  if (!config.speech) return undefined;
  const key = env.SARVAM_API_KEY!.trim();
  const budget = providerBudget(db, config);

  /** Empty when nothing was said. Undefined when a limit is reached or the service does not answer. Its errors, the recording and the text are never logged. */
  async function run(seller: number, id: string, cost: number, path: string, init: RequestInit, field: string): Promise<string | undefined> {
    try {
      const used = (await db.query<{ n: number }>(
        "select count(*)::int as n from provider_spend where provider = 'sarvam' and business_day = (now() at time zone 'Asia/Kolkata')::date and request_id like $1", [`ask:${seller}:%`])).rows[0]!.n;
      if (used >= PER_BUSINESS_PER_DAY) return;
      const r = await budget.run("sarvam", `ask:${seller}:${id}`, cost, async () => {
        const res = await send(`https://api.sarvam.ai/${path}`, { ...init, method: "POST", redirect: "error", signal: AbortSignal.timeout(12_000), headers: { ...init.headers, "api-subscription-key": key } });
        if (!res.ok) { console.warn(`[sarvam] ${path} answered ${res.status}`); throw new Error("Provider unavailable"); }
        return { value: ((await res.json()) as Record<string, unknown>)[field], chargedMicros: cost };
      });
      if ("value" in r && typeof r.value === "string") return r.value.replace(/\s+/g, " ").trim();
    } catch { /* the caller says that it did not work */ }
  }

  return {
    listen(seller: number, id: string, audio: Buffer, type: string, lang: Lang) {
      const body = new FormData();
      body.append("file", new File([new Uint8Array(audio)], `question.${type.slice(6)}`, { type }));
      body.append("model", "saaras:v4");
      body.append("mode", "transcribe");
      body.append("language_code", LOCALE[lang]);
      return run(seller, id, SPEECH_COST, "speech-to-text", { body }, "transcript");
    },
    english(seller: number, id: string, text: string) {
      return run(seller, id, text.length * CHARACTER_COST, "translate", {
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ input: text, source_language_code: "auto", target_language_code: "en-IN", model: "mayura:v1" }),
      }, "translated_text");
    },
  };
}
export type Speech = NonNullable<ReturnType<typeof createSpeech>>;
