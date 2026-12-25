import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import twilio from "twilio";
import { fromPglite, migrate, mockGateway, setOwnerPin, upsertSeller, dispatchVoice, runScheduledReminders,
  memoryOutbox, getOwnerTasks, verifyAuditLog } from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src";
import { providerConfig } from "../src/providerConfig";
import { createTwilioVoice } from "../src/twilioVoice";

const db = fromPglite(new PGlite());
const env = {
  VOICE_PROVIDER: "twilio", TWILIO_SPEECH: "on", ALLOW_PAID_PROVIDERS: "on", TWILIO_ACCOUNT_SID: "AC" + "a".repeat(32),
  TWILIO_AUTH_TOKEN: "fixture", TWILIO_FROM_NUMBER: "+12025550123", TWILIO_ALLOWED_NUMBERS: "+919876543210",
  PUBLIC_BASE_URL: "https://api.example.org",
};
const at = new Date("2026-12-17T11:00:00+05:30");
const early = new Date(+at - 3600000);
let now = early;
const dial = vi.fn(async (_input: unknown) => ({ sid: "CA" + "b".repeat(32) }));
const voice = createTwilioVoice(db, providerConfig(env), env, dial)!;
const app = createApp({ db, now: () => now, voice, authSecret: new Uint8Array(32),
  gateway: mockGateway({ publicBaseUrl: env.PUBLIC_BASE_URL }) });
let seller: number, token: string, invoice: number, buyer: number;
let seq = 0;
const request = (path: string, data: object) => app.request("/api/owner/" + path, {
  method: "POST", headers: { authorization: token, "content-type": "application/json" }, body: JSON.stringify(data),
});
beforeAll(async () => {
  await migrate(db);
  seller = await upsertSeller(db, DEMO_SELLER);
  await setOwnerPin(db, seller, "2468");
  token = "Bearer " + ((await (await request("login", { code: DEMO_SELLER.code, pin: "2468" })).json()) as { token: string }).token;
});
beforeEach(async () => {
  now = early;
  await db.exec("delete from provider_spend");
  dial.mockClear();
  seq++;
  const row = (await db.query<{ id: number; buyer: number }>(
    `with b as (insert into buyers(seller_id,buyer_code,name,phone) values($1,$2,'Private Mills',$3) returning id)
      insert into invoices(seller_id,buyer_id,invoice_number,invoice_date,acceptance_date,due_date,amount)
      select $1,id,$2,'2026-12-01','2026-12-01','2026-12-19',1234 from b returning id::int,buyer_id::int as buyer`,
    [seller, "B" + seq, env.TWILIO_ALLOWED_NUMBERS])).rows[0]!;
  invoice = row.id;
  buyer = row.buyer;
  dial.mockResolvedValue({ sid: "CA" + String(seq).padStart(32, "0") });
});
afterAll(async () => { await db.close(); });

function schedule(delivery?: string, speech = false, language = "gu") {
  return request("voice", { action: "schedule", invoice, speech, language, days: 2, time: "11:00", consent: true, delivery });
}
async function plan(speech = false, language = "gu") {
  const r = await schedule("twilio", speech, language);
  expect(r.status).toBe(200);
  now = at;
  return ((await r.json()) as { id: number }).id;
}
async function state(id: number) {
  return (await db.query("select state,reason,outcome,twilio_sid from voice_calls where id=$1", [id])).rows[0]!;
}
function callback(id: number, event: string, overrides: Record<string,string> = {}, signed = true) {
  const path = "/webhooks/twilio/voice/" + id + "/" + event;
  const params = { AccountSid: env.TWILIO_ACCOUNT_SID, CallSid: "CA" + String(seq).padStart(32, "0"),
    From: env.TWILIO_FROM_NUMBER, To: env.TWILIO_ALLOWED_NUMBERS, CallStatus: "completed", ...overrides };
  const signature = twilio.getExpectedTwilioSignature(env.TWILIO_AUTH_TOKEN, env.PUBLIC_BASE_URL + path, params);
  return app.request(path, { method: "POST", headers: { "x-twilio-signature": signed ? signature : "bad" },
    body: new URLSearchParams(params) });
}

it("keeps legacy schedules simulated and requires an approved destination", async () => {
  expect(createTwilioVoice(db, providerConfig({}), {})).toBeUndefined();
  expect(() => providerConfig({ ...env, TWILIO_ALLOWED_NUMBERS: "" })).toThrow("TWILIO_ALLOWED_NUMBERS");
  expect(() => providerConfig({ ...env, PUBLIC_BASE_URL: "http://example.org" })).toThrow("HTTPS");
  await db.query("update buyers set phone='+919000000000' where id=$1", [buyer]);
  expect((await schedule("twilio")).status).toBe(409);
  const id = ((await (await schedule()).json()) as { id: number }).id;
  await dispatchVoice(db, seller, at, voice);
  expect((await state(id)).state).toBe("simulated");
  expect(dial).not.toHaveBeenCalled();
});

it("claims once, verifies signatures and SID, plays a private prompt and deduplicates opt-out", async () => {
  const id = await plan();
  await dispatchVoice(db, seller, early, voice);
  expect(dial).not.toHaveBeenCalled();
  await Promise.all([request("voice", { action: "run" }), dispatchVoice(db, seller, at, voice)]);
  expect(dial).toHaveBeenCalledTimes(1);
  expect(dial).toHaveBeenCalledWith(expect.objectContaining({ timeLimit: 60, record: false,
    to: env.TWILIO_ALLOWED_NUMBERS, url: env.PUBLIC_BASE_URL + "/webhooks/twilio/voice/" + id + "/answer" }));
  expect((await callback(id, "answer", {}, false)).status).toBe(403);
  expect((await callback(id, "answer", { CallSid: "CA" + "e".repeat(32) })).status).toBe(403);
  const xml = await (await callback(id, "answer")).text();
  expect(xml).toContain("<Gather");
  expect(xml).toContain("gu-IN");
  expect(xml).not.toMatch(/1234|Private Mills/);
  for (let i = 0; i < 2; i++) {
    expect((await callback(id, "digits", { Digits: "9" })).status).toBe(200);
    expect((await callback(id, "status")).status).toBe(204);
  }
  expect(await state(id)).toMatchObject({ state: "closed", outcome: "stop" });
  expect((await db.query("select voice_stopped, amount_paid::int paid from buyers b join invoices i on i.buyer_id=b.id where b.id=$1", [buyer])).rows[0])
    .toEqual({ voice_stopped: true, paid: 0 });
  expect((await db.query("select action from audit_log where entity_type='voice_call' and entity_id=$1 and action in ('voice_digits','voice_status')",[String(id)])).rows).toHaveLength(2);
  expect((await verifyAuditLog(db)).ok).toBe(true);
});

it("rechecks eligibility on answer and handles a signed final status", async () => {
  const id = await plan();
  await runScheduledReminders(db, at, memoryOutbox(), env.PUBLIC_BASE_URL, voice);
  expect(dial).toHaveBeenCalledTimes(1);
  await db.query("update invoices set amount_paid=amount,paid_on='2026-12-17',status='paid' where id=$1", [invoice]);
  expect(await (await callback(id, "answer")).text()).not.toContain("<Gather");
  await callback(id, "status", { CallStatus: "no-answer" });
  expect(await state(id)).toMatchObject({ state: "closed", reason: "Twilio · no-answer" });
});

it("acknowledges without changing money and counts live calls against the message limit", async () => {
  const id = await plan();
  await runScheduledReminders(db, at, memoryOutbox(), env.PUBLIC_BASE_URL, voice);
  expect(dial).toHaveBeenCalledTimes(1);
  await callback(id, "digits", { Digits: "1" });
  await callback(id, "status");
  expect(await state(id)).toMatchObject({ state: "closed", outcome: "acknowledged" });
  expect((await db.query("select amount_paid::int as paid from invoices where id=$1", [invoice])).rows[0]).toEqual({ paid: 0 });
  expect((await db.query("select id from reminder_messages where buyer_id=$1", [buyer])).rows).toHaveLength(0);
});

it("skips a changed phone and never converts permission to a different number", async () => {
  const id = await plan();
  await db.query("update buyers set phone='+919123456789' where id=$1", [buyer]);
  await dispatchVoice(db, seller, at, voice);
  expect((await state(id)).state).toBe("skipped");
  expect(dial).not.toHaveBeenCalled();
});

it("blocks spending over the limit", async () => {
  const id = await plan();
  const off = createTwilioVoice(db, providerConfig({ ...env, TWILIO_TOTAL_USD: "0" }), env, dial);
  await dispatchVoice(db, seller, at, off);
  expect((await state(id)).state).toBe("skipped");
  expect(dial).not.toHaveBeenCalled();
});

it("holds credit on network failure without redialing, then accepts a late callback", async () => {
  const id = await plan();
  dial.mockRejectedValueOnce(new Error("timeout"));
  await dispatchVoice(db, seller, at, voice);
  await dispatchVoice(db, seller, at, voice);
  expect(dial).toHaveBeenCalledTimes(1);
  expect((await state(id)).reason).toContain("uncertain");
  expect((await db.query("select charged_micros from provider_spend where request_id=$1", ["voice:" + id])).rows)
    .toEqual([{ charged_micros: null }]);
  await callback(id, "status");
  await callback(id, "digits", { Digits: "2" });
  expect(await state(id)).toMatchObject({ state: "closed", outcome: "human" });
  await callback(id, "digits", { Digits: "2" });
  expect((await getOwnerTasks(db, seller)).filter(t => t.invoiceNumber === "B" + seq)).toHaveLength(1);
});

it("releases a confirmed rejection and keeps provider errors private", async () => {
  const id = await plan();
  dial.mockRejectedValueOnce({ status: 400, message: "secret" });
  await dispatchVoice(db, seller, at, voice);
  expect((await state(id)).reason).toContain("rejected");
  expect((await db.query("select charged_micros::int as charged from provider_spend where request_id=$1", ["voice:" + id])).rows)
    .toEqual([{ charged: 0 }]);
});

async function startSpeech(language = "en") {
  const id = await plan(true, language);
  await dispatchVoice(db, seller, at, voice);
  const menu = await (await callback(id, "answer")).text();
  expect(menu).toContain('input="dtmf"');
  expect(menu).toContain("/menu");
  expect(menu).not.toContain('input="dtmf speech"');
  const listen = await (await callback(id, "menu", { Digits: "3" })).text();
  expect(listen).toContain('input="dtmf speech"');
  expect(listen).toContain('language="' + language + '-IN"');
  expect(listen).toContain("/listen");
  return id;
}

it.each([
  ["en", "I already paid", "yes", "paid_claim"],
  ["hi", "बिल गलत है", "हाँ", "dispute"],
  ["gu", "કાલે પૈસા આપીશ", "હા", "promise"],
  ["en", "call me later", "yes", "callback"],
  ["en", "I need more time", "yes", "human"],
])("confirms %s speech, creates one review task and never saves the transcript (%s)", async (lang, text, yes, outcome) => {
  const id = await startSpeech(lang!);
  const fields = { SpeechResult: text!, Confidence: "0.93" };
  expect((await callback(id, "listen", fields, false)).status).toBe(403);
  const confirm = await (await callback(id, "listen", fields)).text();
  expect(confirm).toContain("/confirm");
  expect((await state(id)).outcome).toBeNull();
  expect(await (await callback(id, "listen", fields)).text()).not.toContain("Gather");
  for (let attempt = 0; attempt < 2; attempt++)
    await callback(id, "confirm", { SpeechResult: yes! });
  expect((await state(id)).outcome).toBe(outcome);
  expect((await getOwnerTasks(db, seller)).filter(t => t.invoiceNumber === "B" + seq)).toHaveLength(1);
  expect((await db.query("select status, amount_paid::int paid from invoices where id=$1", [invoice])).rows)
    .toEqual([{ status: "open", paid: 0 }]);
  const saved = await db.query("select * from voice_calls where id=$1", [id]);
  expect(saved.rows[0]?.speech_intent).toBeNull();
  expect(JSON.stringify(saved.rows)).not.toContain(text);
  expect(JSON.stringify((await db.query("select payload from audit_log")).rows)).not.toContain(text);
  expect((await db.query("select reserved_micros::int amount from provider_spend")).rows).toEqual([{ amount: 160000 }]);
});

it("does not start recognition without consent and never upgrades a keypad-only job", async () => {
  expect((await schedule("simulated", true)).status).toBe(409);
  const id = await plan(true);
  await dispatchVoice(db, seller, at, voice);
  for (const event of ["listen", "confirm", "digits"])
    await callback(id, event, { SpeechResult: "stop calling", Digits: "9" });
  expect((await state(id)).outcome).toBeNull();
  await callback(id, "menu", { Digits: "1" });
  expect((await state(id)).outcome).toBe("acknowledged");
});

it("gives uncertain replies a keypad exit and does not treat silence as acceptance", async () => {
  const id = await startSpeech();
  const fallback = await (await callback(id, "listen", { SpeechResult: "I already paid", Confidence: "0.1" })).text();
  expect(fallback).toContain('input="dtmf"');
  expect(fallback).toContain("/fallback");
  await callback(id, "fallback", {});
  expect((await state(id)).outcome).toBeNull();
});

it("accepts a verbal stop immediately and blocks future calls", async () => {
  const id = await startSpeech("hi");
  await callback(id, "listen", { SpeechResult: "कॉल बंद करो" });
  expect((await state(id)).outcome).toBe("stop");
  expect((await db.query("select voice_stopped from buyers where id=$1", [buyer])).rows[0]?.voice_stopped).toBe(true);
});

it("leaves declined interpretations unconfirmed", async () => {
  const id = await startSpeech();
  await callback(id, "listen", { SpeechResult: "wrong invoice" });
  await callback(id, "confirm", { SpeechResult: "No." });
  await callback(id, "confirm", { Digits: "1" });
  expect((await state(id)).outcome).toBeNull();
  expect((await getOwnerTasks(db, seller)).some(t => t.invoiceNumber === "B" + seq)).toBe(false);
});

it("blocks dialing when the speech reserve would exceed the daily cap", async () => {
  const id = await plan(true);
  const limited = createTwilioVoice(db, providerConfig({ ...env, TWILIO_DAILY_USD: "0.15" }), env, dial);
  await dispatchVoice(db, seller, at, limited);
  expect((await state(id)).state).toBe("skipped");
  expect(dial).not.toHaveBeenCalled();
});

it("clears pending claims after hangup and ignores late confirmations", async () => {
  const id = await startSpeech();
  await callback(id, "listen", { SpeechResult: "payment done" });
  await callback(id, "status");
  await callback(id, "confirm", { SpeechResult: "yes" });
  const { rows } = await db.query("select state, speech_intent, outcome from voice_calls where id=$1", [id]);
  expect(rows[0]).toEqual({ state: "closed", speech_intent: null, outcome: null });
});

it("requires explicit enablement, preserves keypad delivery and rejects an unsafe turn reserve", async () => {
  expect(() => providerConfig({ ...env, TWILIO_SPEECH_PER_TURN_USD: "0.001" })).toThrow("reserved");
  const off = createTwilioVoice(db, providerConfig({ ...env, TWILIO_SPEECH: "off" }), env, dial)!;
  const id = await plan(true);
  await dispatchVoice(db, seller, at, off);
  const menu = await (await callback(id, "answer")).text();
  expect(menu).toContain("/digits");
  expect(menu).not.toContain("/menu");
  expect((await db.query("select reserved_micros::int amount from provider_spend")).rows).toEqual([{ amount: 100000 }]);
});

it("asks Twilio about a call with no result instead of dialing again", async () => {
  const sid = "CA" + String(seq).padStart(32, "0");
  const wait = (m: number) => new Date(+at + m * 60_000);
  const found = (over = {}) => ({ sid, status: "no-answer", dateCreated: at, ...over });
  const lookup = { get: vi.fn(async (_: string) => found()), list: vi.fn(async () => [found(), found({ sid: "CA" + "e".repeat(32), dateCreated: wait(-30) })]) };
  const asking = createTwilioVoice(db, providerConfig(env), env, dial, lookup)!;

  // The status report was lost.
  const id = await plan();
  await dispatchVoice(db, seller, at, asking);
  await dispatchVoice(db, seller, wait(2), asking);
  expect(lookup.get).not.toHaveBeenCalled(); // it may still be ringing
  await dispatchVoice(db, seller, wait(5), asking);
  expect(await state(id)).toMatchObject({ state: "closed", reason: "Twilio · no-answer" });

  // Placing the call timed out, so there is no reference. One call at that moment matches.
  await db.query("update voice_calls set state='dialing', reason='x', twilio_sid=null where id=$1", [id]);
  lookup.list.mockResolvedValueOnce([found(), found({ sid: "CA" + "d".repeat(32) })]); // two could be ours: do not guess
  await dispatchVoice(db, seller, wait(5), asking);
  expect((await state(id)).state).toBe("dialing");
  await dispatchVoice(db, seller, wait(5), asking);
  expect(await state(id)).toMatchObject({ state: "closed", reason: "Twilio · no-answer", twilio_sid: sid });
  expect(dial).toHaveBeenCalledTimes(1);
});

it("frees the bill after a day without a result, and still believes a late one", async () => {
  const id = await plan();
  dial.mockRejectedValueOnce(new Error("timeout"));
  await dispatchVoice(db, seller, at, voice);
  await dispatchVoice(db, seller, new Date(+at + 25 * 3_600_000), undefined); // even with calling switched off
  expect(await state(id)).toMatchObject({ state: "closed", reason: "Twilio · unknown" });
  await callback(id, "status", { CallStatus: "busy" });
  await callback(id, "status", { CallStatus: "completed" }); // a repeat with another result changes nothing
  expect(await state(id)).toMatchObject({ state: "closed", reason: "Twilio · busy" });
  expect((await db.query("select state from delivery_events where call_id=$1 order by id", [id])).rows.map((r) => r.state))
    .toEqual(["scheduled", "dialing", "dialing", "unknown", "busy"]);
  expect((await verifyAuditLog(db)).ok).toBe(true);
});
