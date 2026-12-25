import twilio from "twilio";
import { dialogueXml, nextTurn, type Intent, type Step } from "./voiceDialogue";
import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { appendAudit, eligibleForVoice, requestVoiceFollowUp, type Db } from "@rinmukti/db";
import { providerBudget } from "./providerBudget";
import type { ProviderConfig } from "./providerConfig";

type Language = "en" | "hi" | "gu";
const prompts = {
  en: "Hello. This is an automated reminder from Rinmukti. Please check your invoice for the payment due date. Press 1 to acknowledge, 2 to request a call from the business, or 9 to stop voice reminders.",
  hi: "नमस्ते। यह ऋणमुक्ति का स्वचालित संदेश है। भुगतान की अंतिम तारीख के लिए अपना बिल देखें। संदेश मिलने की पुष्टि के लिए एक, व्यापारी से बात करने के लिए दो, या आगे से कॉल बंद करने के लिए नौ दबाएँ।",
  gu: "નમસ્તે. આ ઋણમુક્તિનો આપમેળે મોકલેલો સંદેશ છે. ચુકવણીની છેલ્લી તારીખ માટે તમારું બિલ જુઓ. સંદેશ મળ્યાની ખાતરી માટે એક, વેપારી સાથે વાત કરવા માટે બે, અથવા ફોન બંધ કરવા માટે નવ દબાવો.",
};
const finalStatuses = new Set(["completed", "busy", "failed", "no-answer", "canceled"]);
const sidPattern = /^CA[a-f0-9]{32}$/i;
type Dial = (input: {
  to: string; from: string; url: string; method: "POST"; timeout: number; timeLimit: number;
  statusCallback: string; statusCallbackMethod: "POST"; record: false;
}) => Promise<{ sid: string }>;

type Found = { sid: string; status: string; dateCreated: Date };
/** Read-only questions to Twilio about calls already placed. */
interface Lookup { get(sid: string): Promise<Found>; list(to: string, from: string, after: Date): Promise<Found[]> }

function instructions(language?: Language, action?: string) {
  const response = new twilio.twiml.VoiceResponse();
  if (language && action) {
    const gather = response.gather({ input: ["dtmf"], numDigits: 1, timeout: 5, action, method: "POST" });
    gather.say({ voice: `Google.${language}-IN-Standard-A`, language: `${language}-IN` }, prompts[language]);
  }
  response.hangup();
  return response.toString();
}

export function createTwilioVoice(db: Db, config: ProviderConfig, env: NodeJS.ProcessEnv, mockDial?: Dial, mockLookup?: Lookup) {
  if (config.voice !== "twilio" || !config.paid) return undefined;
  const account = env.TWILIO_ACCOUNT_SID!;
  const token = env.TWILIO_AUTH_TOKEN!;
  const from = env.TWILIO_FROM_NUMBER!;
  const origin = env.PUBLIC_BASE_URL!.replace(/\/$/, "");
  const allowed = new Set(env.TWILIO_ALLOWED_NUMBERS!.split(",").map(n => n.trim()));
  const allows = (phone: string) => allowed.has(phone);
  const budget = providerBudget(db, config);
  const maximum = Math.ceil(config.maxCallSeconds / 60) * config.voiceMinuteMicros;
  const client = mockDial ? null : twilio(account, token, { autoRetry: false, timeout: 8000 });
  const send: Dial = mockDial ?? (input => client!.calls.create(input));
  const lookup: Lookup | undefined = mockLookup ?? (client ? {
    get: (sid) => client.calls(sid).fetch(),
    list: (to, from, startTimeAfter) => client.calls.list({ to, from, startTimeAfter, limit: 50 }),
  } : undefined);
  const base = (id: number) => origin + "/webhooks/twilio/voice/" + id;

  async function dial(id: number, phone: string, speech: boolean) {
    const key = "voice:" + id;
    // A worker crash or timeout must never cause a second PSTN call.
    const reservation = allows(phone) ? await budget.reserve("twilio", key, maximum + (speech ? 2 * config.speechTurnMicros : 0)) : "disabled";
    if (reservation === "duplicate") return;
    let sid: string | null = null;
    let reason = "Twilio blocked by configuration or budget";
    let state = "skipped";
    if (reservation === "reserved") {
      state = "dialing";
      try {
        const result = await send({
          to: phone, from, url: base(id) + "/answer", method: "POST",
          statusCallback: base(id) + "/status", statusCallbackMethod: "POST",
          timeout: 20, timeLimit: config.maxCallSeconds, record: false,
        });
        if (!sidPattern.test(result.sid)) throw new Error("Invalid call reference");
        sid = result.sid;
        reason = "Accepted by Twilio. Waiting for the final call status.";
      } catch (err) {
        const status = (err as { status?: number })?.status;
        if (status && [400, 401, 403, 404, 429].includes(status)) {
          await budget.settle("twilio", key, 0);
          state = "closed";
          reason = "Twilio · rejected";
        } else {
          reason = "Delivery uncertain. Check Twilio before scheduling another call.";
        }
      }
    }
    await db.transaction(async tx => {
      const changed = await tx.query(
        `update voice_calls set state=$2,reason=$3,twilio_sid=coalesce(twilio_sid,$4),
           attempted_at=case when $2='skipped' then null else attempted_at end
         where id=$1 and state='dialing' and delivery='twilio' and (twilio_sid is null or twilio_sid=$4) returning id`,
        [id, state, reason, sid]);
      if (changed.rows.length) await appendAudit(tx, { actor: "scheduler", action: "voice_dispatch",
        entityType: "voice_call", entityId: id, payload: { state, reason } });
    });
  }

  /**
   * Calls whose result never came back: a lost status report, or a timeout while placing the call. Only asks; never dials.
   * Without a call reference, a call counts as ours only when exactly one unknown call to that number was made at that moment.
   */
  async function reconcile(seller: number, now: Date) {
    if (!lookup) return;
    const waiting = (await db.query<{ id: number; sid: string | null; phone: string; at: Date }>(
      `select v.id::int, v.twilio_sid as sid, v.consent_phone as phone, v.attempted_at as at
         from voice_calls v join invoices i on i.id=v.invoice_id
        where i.seller_id=$1 and v.state='dialing' and v.delivery='twilio' and v.attempted_at < $2 order by v.id desc limit 10`,
      [seller, new Date(+now - (config.maxCallSeconds + 120) * 1000)])).rows;
    for (const w of waiting) {
      let found: Found | undefined;
      try {
        if (w.sid) found = await lookup.get(w.sid);
        else {
          const at = +new Date(w.at);
          const near = (await lookup.list(w.phone, from, new Date(at - 60_000)))
            .filter(c => Math.abs(+new Date(c.dateCreated) - at) <= 60_000 && sidPattern.test(c.sid));
          const known = new Set((await db.query<{ sid: string }>("select twilio_sid as sid from voice_calls where twilio_sid = any($1::text[])", [near.map(c => c.sid)])).rows.map(r => r.sid));
          const ours = near.filter(c => !known.has(c.sid));
          if (ours.length === 1) found = ours[0];
        }
      } catch { continue; } // asked again on the next run
      if (!found || !finalStatuses.has(found.status)) continue;
      const { sid, status } = found;
      await db.transaction(async tx => {
        const closed = await tx.query(
          `update voice_calls set state='closed', reason=$2, twilio_sid=$3, speech_intent=null
            where id=$1 and state='dialing' and (twilio_sid is null or twilio_sid=$3)
              and not exists (select 1 from voice_calls o where o.twilio_sid=$3 and o.id<>$1) returning id`, [w.id, "Twilio · " + status, sid]);
        if (closed.rows.length) await appendAudit(tx, { actor: "twilio", action: "voice_status", entityType: "voice_call", entityId: w.id, payload: { status, source: "lookup" }, at: now });
      });
    }
  }

  function register(app: Hono) {
    app.post("/webhooks/twilio/voice/:id/:event", bodyLimit({ maxSize: 16384 }), async c => {
      const { id, event } = c.req.param();
      if (!/^[1-9]\d{0,9}$/.test(id) || !["answer", "digits", "status", "menu", "listen", "confirm", "fallback"].includes(event)) return c.body(null, 404);
      if (!c.req.header("content-type")?.startsWith("application/x-www-form-urlencoded")) return c.body(null, 415);
      const params = new URLSearchParams(await c.req.text());
      const fields = Object.fromEntries(params);
      const signature = c.req.header("x-twilio-signature") ?? "";
      if (params.size !== Object.keys(fields).length || !signature || new URL(c.req.url).search ||
          !twilio.validateRequest(token, signature, base(Number(id)) + "/" + event, fields) ||
          fields.AccountSid !== account || fields.From !== from || !sidPattern.test(fields.CallSid ?? "")) {
        return c.body(null, 403);
      }
      const sid = fields.CallSid!;
      const status = fields.CallStatus ?? "";
      if (event === "status" && !finalStatuses.has(status)) return c.body(null, 204);
      const result = await db.transaction(async tx => {
        const row = (await tx.query<{
          speech_step: Step | null; speech_intent: Intent | null;
          language: Language; buyer: number; outcome: string | null; state: string; reason: string | null; eligible: boolean;
        }>(`select v.speech_step,v.speech_intent,v.language,i.buyer_id::int as buyer,v.outcome,v.state,v.reason,
            (${eligibleForVoice} and b.phone=v.consent_phone) as eligible
          from voice_calls v join invoices i on i.id=v.invoice_id
          join buyers b on b.id=i.buyer_id and b.seller_id=i.seller_id
          where v.id=$1 and v.delivery='twilio' and v.state in ('dialing','closed')
            and v.consent_phone=$2 and (v.twilio_sid=$3 or (v.twilio_sid is null and (v.state='dialing' or v.reason='Twilio · unknown')))
          for update of b,i,v`, [id, fields.To, sid])).rows[0];
        if (!row) return null;
        const lost = row.reason === "Twilio · unknown"; // given up on, but a real result still counts
        if (row.state === "dialing" || lost) await tx.query("update voice_calls set twilio_sid=$2 where id=$1 and twilio_sid is null", [id, sid]);
        const active = row.state === "dialing" && row.eligible && allows(fields.To!) && !row.outcome;
        const root = base(Number(id));
        if (event === "answer") {
          if (!active) return instructions();
          if (!row.speech_step) return instructions(row.language, root + "/digits");
          return row.speech_step === "menu" && config.speechEnabled
            ? dialogueXml(row.language, root, { step: "menu" }) : instructions();
        }
        let reply = instructions();
        let outcome: string | undefined;
        if (event !== "status") {
          if (row.outcome) return reply;
          if (row.speech_step) {
            if (event !== row.speech_step || !config.speechEnabled) return reply;
            const turn = nextTurn(row.speech_step, row.speech_intent, fields);
            if (!active && !(turn.step === "done" && turn.outcome === "stop")) return reply;
            await tx.query("update voice_calls set speech_step=$2,speech_intent=$3 where id=$1",
              [id, turn.step, turn.step === "confirm" ? turn.intent : null]);
            reply = dialogueXml(row.language, root, turn);
            if (turn.step !== "done" || !turn.outcome) return reply;
            outcome = turn.outcome;
          } else {
            if (event !== "digits") return reply;
            outcome = fields.Digits === "1" ? "acknowledged" : fields.Digits === "2" ? "human"
              : fields.Digits === "9" ? "stop" : undefined;
            if (!outcome) return reply;
          }
          if (outcome !== "stop" && outcome !== "acknowledged" && row.eligible) await requestVoiceFollowUp(tx, Number(id));
          if (outcome === "stop") {
            await tx.query("update buyers set voice_stopped=true where id=$1", [row.buyer]);
            await tx.query(`update voice_calls set state='cancelled',reason='Buyer stopped voice calls'
              where state='scheduled' and invoice_id in (select id from invoices where buyer_id=$1)`, [row.buyer]);
          }
          await tx.query("update voice_calls set outcome=$2 where id=$1", [id, outcome]);
        } else {
          if (row.state === "closed" && !lost) return instructions();
          await tx.query("update voice_calls set state='closed',reason=$2,speech_intent=null where id=$1", [id, "Twilio · " + status]);
        }
        await appendAudit(tx, { actor: "twilio", action: "voice_" + event, entityType: "voice_call", entityId: id,
          payload: event === "status" ? { status } : { outcome } });
        return reply;
      });
      if (!result) return c.body(null, 403);
      if (event === "status") return c.body(null, 204);
      return c.body(result, 200, { "Content-Type": "text/xml; charset=utf-8", "Cache-Control": "no-store" });
    });
  }
  return { allows, dial, reconcile, register, speechEnabled: config.speechEnabled };
}
export type TwilioVoice = ReturnType<typeof createTwilioVoice>;
