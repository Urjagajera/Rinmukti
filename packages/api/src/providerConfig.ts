type Env = Record<string, string | undefined>;
export type AiProvider = "groq" | "gemini" | "openrouter";
export type MeteredProvider = "openrouter" | "twilio" | "sarvam";
export type Budget = { dailyMicros: number; totalMicros: number };

function choice<T extends string>(env: Env, name: string, allowed: readonly T[]): T {
  const value = env[name]?.trim() || allowed[0]!;
  const match = allowed.find(option => option === value);
  if (!match) throw new Error(name + " must be one of " + allowed.join(", "));
  return match;
}

function integer(env: Env, name: string, fallback: number, max: number) {
  const value = env[name]?.trim() || String(fallback);
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > max) {
    throw new Error(name + " must be an integer from 1 to " + max);
  }
  return Number(value);
}

// Parse decimal dollars exactly. Never round small budgets up or interpret exponents.
function micros(env: Env, name: string, fallback: string) {
  const value = env[name]?.trim() || fallback;
  if (!/^\d{1,6}(\.\d{1,6})?$/.test(value)) throw new Error(name + " must be nonnegative USD (up to 6 decimals)");
  const [whole, fraction = ""] = value.split(".");
  return Number(whole) * 1_000_000 + Number(fraction.padEnd(6, "0"));
}

/** Safe to print. Credentials stay in the server environment. */
export function providerConfig(env: Env) {
  const ai = choice(env, "AI_PROVIDER", ["rules", "groq", "gemini", "openrouter"]);
  const fallback = choice(env, "AI_FALLBACK", ["rules", "gemini", "openrouter", "gemini,openrouter"]);
  const voice = choice(env, "VOICE_PROVIDER", ["simulated", "twilio"]);
  const paid = choice(env, "ALLOW_PAID_PROVIDERS", ["off", "on"]) === "on";
  if (fallback.startsWith("gemini") && ai !== "groq") throw new Error("Gemini fallback requires Groq as primary");
  if (fallback === "openrouter" && (ai === "rules" || ai === "openrouter")) {
    throw new Error("AI_FALLBACK=openrouter requires a groq or gemini primary");
  }
  const required = (...names: string[]) => {
    const missing = names.filter(name => !env[name]?.trim());
    if (missing.length) throw new Error("Missing " + missing.join(", "));
  };
  const aiRoute: AiProvider[] = ai === "rules" ? [] : [ai];
  if (fallback.startsWith("gemini")) aiRoute.push("gemini");
  if (fallback.endsWith("openrouter")) aiRoute.push("openrouter");
  if (aiRoute.includes("groq")) required("GROQ_API_KEY");
  if (aiRoute.includes("gemini")) required("GEMINI_API_KEY");
  const router = aiRoute.includes("openrouter");
  if (!paid && (router || voice === "twilio")) throw new Error("OpenRouter and Twilio require ALLOW_PAID_PROVIDERS=on");
  if (router) required("OPENROUTER_API_KEY");
  if (voice === "twilio") {
    required("TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM_NUMBER", "TWILIO_ALLOWED_NUMBERS", "PUBLIC_BASE_URL");
    if (!/^AC[0-9a-f]{32}$/i.test(env.TWILIO_ACCOUNT_SID!)) throw new Error("Invalid TWILIO_ACCOUNT_SID");
    if (env.TWILIO_FROM_NUMBER!.startsWith("+91")) throw new Error("India calls need a non-Indian TWILIO_FROM_NUMBER");
    if (!env.TWILIO_ALLOWED_NUMBERS!.split(",").every(n => /^\+91[6-9]\d{9}$/.test(n.trim())))
      throw new Error("TWILIO_ALLOWED_NUMBERS must list +91 mobile numbers");
    const url = URL.parse(env.PUBLIC_BASE_URL!);
    if (!url || url.protocol !== "https:" || url.origin !== env.PUBLIC_BASE_URL!.replace(/\/$/, ""))
      throw new Error("Twilio requires an HTTPS PUBLIC_BASE_URL origin");
    if (!/^\+[1-9]\d{6,14}$/.test(env.TWILIO_FROM_NUMBER!)) throw new Error("TWILIO_FROM_NUMBER must use E.164");
  }
  const speechEnabled = choice(env, "TWILIO_SPEECH", ["off", "on"]) === "on";
  const speechTurnMicros = micros(env, "TWILIO_SPEECH_PER_TURN_USD", "0.03");
  if (speechEnabled && (voice !== "twilio" || speechTurnMicros < 30000))
    throw new Error("Speech requires Twilio and at least 0.03 USD reserved per turn");
  const voiceMinuteMicros = micros(env, "TWILIO_RESERVE_PER_MINUTE_USD", "0.10");
  if (voice === "twilio" && voiceMinuteMicros < 100000)
    throw new Error("TWILIO_RESERVE_PER_MINUTE_USD must be at least 0.10");
  // Speech has no other use than Ask Rinmukti, so its key and the permission to spend are enough.
  const speech = paid && Boolean(env.SARVAM_API_KEY?.trim());
  const budgets: Record<MeteredProvider, Budget> = {
    openrouter: {
      dailyMicros: micros(env, "OPENROUTER_DAILY_USD", "0.10"),
      totalMicros: micros(env, "OPENROUTER_TOTAL_USD", "1"),
    },
    sarvam: {
      dailyMicros: micros(env, "SARVAM_DAILY_USD", "0.25"),
      totalMicros: micros(env, "SARVAM_TOTAL_USD", "1"),
    },
    twilio: {
      dailyMicros: micros(env, "TWILIO_DAILY_USD", "1"),
      totalMicros: micros(env, "TWILIO_TOTAL_USD", "3"),
    },
  };
  return {
    ai, fallback, aiRoute, voice, speech, paid, budgets,
    maxOutputTokens: integer(env, "AI_MAX_OUTPUT_TOKENS", 500, 8192),
    voiceMinuteMicros, speechEnabled, speechTurnMicros,
    maxCallSeconds: integer(env, "TWILIO_MAX_CALL_SECONDS", 60, 600),
    database: env.SUPABASE_POOLER_URL ? "Supabase session pooler" : env.DATABASE_URL ? "PostgreSQL" : "local PGlite",
    payments: env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET && env.RAZORPAY_WEBHOOK_SECRET
      ? (env.RAZORPAY_KEY_ID.startsWith("rzp_test_") ? "Razorpay test" : "Razorpay LIVE") : "mock",
    credentialsPresent: {
      groq: Boolean(env.GROQ_API_KEY?.trim()),
      gemini: Boolean(env.GEMINI_API_KEY?.trim()),
      openrouter: Boolean(env.OPENROUTER_API_KEY?.trim()),
      twilio: [env.TWILIO_ACCOUNT_SID, env.TWILIO_AUTH_TOKEN, env.TWILIO_FROM_NUMBER].every(v => v?.trim()),
    },
  };
}

export type ProviderConfig = ReturnType<typeof providerConfig>;

export function providerSummary(config: ProviderConfig) {
  const money = (n: number) => "$" + (n / 1_000_000).toFixed(6).replace(/(\.\d{2,}?)0+$/, "$1");
  return [
    `Database ${config.database} | Payments ${config.payments}`,
    "Configured credentials (presence only) " + (Object.entries(config.credentialsPresent)
      .filter(([, ready]) => ready).map(([name]) => name).join(", ") || "none"),
    `AI ${[...config.aiRoute, "rules"].join(" → ")} | ${config.maxOutputTokens} output tokens`,
    `Voice ${config.voice} | ${config.maxCallSeconds} seconds | spoken replies ${config.speechEnabled ? "optional" : "off"}`,
    `Questions by voice and in other languages ${config.speech ? "Sarvam" : "off"}`,
    `Paid AI and voice permission ${config.paid ? "on" : "off"}`,
    ...Object.entries(config.budgets).map(([name, b]) =>
      `${name} limits ${money(b.dailyMicros)}/IST day, ${money(b.totalMicros)} total`),
    "Ask uses local rules first. AI matching requires owner opt-in. Phone calls require an explicitly scheduled Twilio reminder.",
  ].join("\n");
}
