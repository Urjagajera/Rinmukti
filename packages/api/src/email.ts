/** M53: reminder email through Resend, and its signed delivery reports. Off unless EMAIL_PROVIDER=resend. */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { hostingSettings } from "./hosting";
import { applyEmailReport, EMAIL_ADDRESS, type Db, type EmailSender, type SendOutcome } from "@rinmukti/db";

type Env = Record<string, string | undefined>;
const PROVIDER = "resend";
/** Names reserved for examples and tests. The demo buyers use them, so nothing may ever be sent there. */
const RESERVED = /(^|[.@])(example\.(com|org|net)|example|test|invalid|localhost)$/i;

/** Fixed messages only: never a key or an address. */
export function emailConfig(env: Env) {
  const provider = env.EMAIL_PROVIDER?.trim() || "off";
  if (provider === "off") return null;
  if (provider !== PROVIDER) throw new Error("EMAIL_PROVIDER must be off or resend");
  const need = (name: string) => {
    const value = env[name]?.trim();
    if (!value) throw new Error("Missing " + name);
    return value;
  };
  const key = need("RESEND_API_KEY");
  const from = need("EMAIL_FROM");
  if (!EMAIL_ADDRESS.test(from)) throw new Error("EMAIL_FROM must be a plain address such as reminders@yourdomain.in");
  const recipients = need("EMAIL_ALLOWED_RECIPIENTS").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const everyone = recipients.length === 1 && recipients[0] === "*";
  if (!everyone && !recipients.every((r) => EMAIL_ADDRESS.test(r))) throw new Error("EMAIL_ALLOWED_RECIPIENTS must list addresses, or be * for every buyer");
  if (everyone && URL.parse(env.PUBLIC_BASE_URL ?? "")?.protocol !== "https:") throw new Error("Emailing every buyer needs an HTTPS PUBLIC_BASE_URL, or the payment links will not open");
  // Otherwise a stranger could register a business, name it after someone else and mail anyone through this server.
  if (everyone && hostingSettings(env as NodeJS.ProcessEnv).registration) {
    throw new Error("Emailing every buyer is not allowed while anyone can register. Set ALLOW_REGISTRATION=off or list the recipients");
  }
  const limit = env.EMAIL_DAILY_LIMIT?.trim() || "50";
  if (!/^\d{1,5}$/.test(limit) || Number(limit) < 1) throw new Error("EMAIL_DAILY_LIMIT must be a whole number from 1");
  const webhookSecret = env.RESEND_WEBHOOK_SECRET?.trim() || null;
  if (webhookSecret && !/^whsec_[A-Za-z0-9+/=]{16,}$/.test(webhookSecret)) throw new Error("RESEND_WEBHOOK_SECRET must start with whsec_");
  return { key, from, everyone, recipients: new Set(recipients), dailyLimit: Number(limit), webhookSecret };
}

export function createEmailSender(env: Env, request: typeof fetch = fetch): EmailSender | undefined {
  const config = emailConfig(env);
  if (!config) return undefined;
  return {
    name: PROVIDER,
    dailyLimit: config.dailyLimit,
    allows: (address) => !RESERVED.test(address) && (config.everyone || config.recipients.has(address.toLowerCase())),
    async send(email): Promise<SendOutcome> {
      let res: Response;
      try {
        res = await request("https://api.resend.com/emails", {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
          headers: { authorization: `Bearer ${config.key}`, "content-type": "application/json", "idempotency-key": email.key },
          body: JSON.stringify({
            // Quotes, brackets and line breaks could otherwise change who the email is from.
            from: `"${email.fromName.replace(/["\\<>\p{Cc}]/gu, " ").slice(0, 80)} via Rinmukti" <${config.from}>`,
            to: [email.to],
            reply_to: email.replyTo,
            subject: email.subject,
            text: email.text,
            ...(email.stopUrl ? { headers: { "List-Unsubscribe": `<${email.stopUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } } : {}),
            tags: [{ name: "reminder", value: email.key }],
          }),
        });
      } catch {
        return { status: "retry", note: "no_answer", maybeSent: true };
      }
      if (res.ok) {
        const id = ((await res.json().catch(() => null)) as { id?: unknown } | null)?.id;
        return typeof id === "string" ? { status: "accepted", ref: id } : { status: "retry", note: "no_answer", maybeSent: true };
      }
      if (res.status === 429) return { status: "retry", note: "busy", maybeSent: false };
      // 409: the same key is being handled right now.
      if (res.status >= 500 || res.status === 409) return { status: "retry", note: "provider_error", maybeSent: true };
      return { status: "refused", note: res.status === 401 || res.status === 403 ? "sender_not_allowed" : "refused" };
    },
    async check(ref) {
      const res = await request(`https://api.resend.com/emails/${encodeURIComponent(ref)}`, {
        redirect: "error", signal: AbortSignal.timeout(5_000), headers: { authorization: `Bearer ${config.key}` },
      });
      const last = res.ok ? ((await res.json()) as { last_event?: unknown }).last_event : null;
      const state = typeof last === "string" && Object.hasOwn(LAST_EVENT, last) ? LAST_EVENT[last as keyof typeof LAST_EVENT] : null;
      return state && { state, note: null };
    },
  };
}

/** Standard signature check: id, timestamp and raw body, HMAC-SHA256 with the decoded secret. */
export function signatureValid(secret: string, headers: { id?: string; timestamp?: string; signature?: string }, body: string, now: Date, toleranceSeconds = 300) {
  const { id, timestamp, signature } = headers;
  if (!id || !signature || !timestamp || !/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(now.getTime() / 1000 - Number(timestamp)) > toleranceSeconds) return false;
  const expected = createHmac("sha256", Buffer.from(secret.replace(/^whsec_/, ""), "base64")).update(`${id}.${timestamp}.${body}`).digest();
  return signature.split(" ").some((part) => {
    const [version, value] = part.split(",");
    const given = Buffer.from(value ?? "", "base64");
    return version === "v1" && given.length === expected.length && timingSafeEqual(given, expected);
  });
}

const STATES = {
  "email.sent": "submitted", "email.delivered": "delivered", "email.bounced": "bounced",
  "email.complained": "complained", "email.failed": "failed", "email.suppressed": "failed",
} as const;

/** The latest event when asked. An opened email was delivered. */
const LAST_EVENT = {
  queued: "submitted", scheduled: "submitted", sent: "submitted", delivery_delayed: "submitted", delivered: "delivered", opened: "delivered", clicked: "delivered",
  bounced: "bounced", complained: "complained", failed: "failed", suppressed: "failed", canceled: "failed",
} as const;

export function registerEmailReports(app: Hono, db: Db, secret: string, now: () => Date) {
  app.post("/webhooks/resend", bodyLimit({ maxSize: 262_144 }), async (c) => {
    const body = await c.req.text(); // the signature covers the exact raw body
    const headers = { id: c.req.header("svix-id"), timestamp: c.req.header("svix-timestamp"), signature: c.req.header("svix-signature") };
    if (!signatureValid(secret, headers, body, now())) return c.json({ error: "invalid_signature" }, 401);
    let event: { type?: string; data?: { email_id?: unknown; tags?: { reminder?: unknown }; bounce?: { type?: unknown } } } | null = null;
    try {
      event = JSON.parse(body);
    } catch {
      return c.json({ error: "invalid_body" }, 400);
    }
    const state = Object.hasOwn(STATES, event?.type ?? "") ? STATES[event!.type as keyof typeof STATES] : null;
    const key = event?.data?.tags?.reminder;
    const ref = event?.data?.email_id;
    if (!state || typeof key !== "string" || typeof ref !== "string") return c.json({ outcome: "ignored" });
    const note = state === "bounced" ? (event?.data?.bounce?.type === "Temporary" ? "temporary" : "permanent") : null;
    const changed = await applyEmailReport(db, PROVIDER, { key, ref, state, note }, now());
    return c.json({ outcome: changed ? "recorded" : "no_change" });
  });
}
