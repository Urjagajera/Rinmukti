import { PGlite } from "@electric-sql/pglite";
import { beforeAll, expect, it, vi } from "vitest";
import { questions, type Answer } from "@rinmukti/core";
import { fromPglite, listAskChats, migrate, mockGateway, setOwnerPin, upsertSeller, type AskMessage, type Db } from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src";
import { providerConfig } from "../src/providerConfig";
import { createSpeech } from "../src/sarvam";

let db: Db, app: ReturnType<typeof createApp>, seller: number, owner: string, other: string;
/** Stands in for Sarvam: what it hears and how it translates are set by each test. */
let heard = "", english = "", status = 200;
const sarvam = vi.fn(async (url: string | URL | Request) =>
  Response.json(String(url).endsWith("speech-to-text") ? { transcript: heard } : { translated_text: english }, { status }));
const env = { SARVAM_API_KEY: "test-key", ALLOW_PAID_PROVIDERS: "on" } as unknown as NodeJS.ProcessEnv;
const now = () => new Date("2026-12-28T06:00:00Z");
const WEBM = Buffer.concat([Buffer.from("1a45dfa3", "hex"), Buffer.alloc(200)]);

const call = (path: string, token = owner, body?: unknown) => app.request(`/api/owner/ask${path}`, body === undefined ? { headers: { authorization: token } }
  : { method: "POST", headers: { authorization: token, "content-type": "application/json" }, body: JSON.stringify(body) });
const ask = async (body: object, token = owner) => {
  const r = await call("", token, body);
  expect(r.status).toBe(200);
  return (await r.json()) as Answer & { chatId: number; messageId: number };
};
const speak = (body: Buffer, lang = "hi", token = owner) => app.request(`/api/owner/ask/voice?lang=${lang}`, { method: "POST", headers: { authorization: token }, body: new Uint8Array(body) });
const messages = async (id: number, token = owner) => ((await (await call(`/chats/${id}`, token)).json()) as { messages: AskMessage[] }).messages;

beforeAll(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  seller = await upsertSeller(db, DEMO_SELLER);
  const second = await upsertSeller(db, { ...DEMO_SELLER, code: "OTHER", udyamNumber: "UDYAM-DEMO-0000002", gstin: undefined });
  for (const id of [seller, second]) await setOwnerPin(db, id, "2468");
  app = createApp({ db, gateway: mockGateway({ publicBaseUrl: "http://test" }), authSecret: new TextEncoder().encode("x".repeat(32)), now, speech: createSpeech(db, providerConfig(env), env, sarvam as unknown as typeof fetch) });
  const login = async (code: string) => "Bearer " + ((await (await app.request("/api/owner/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, pin: "2468" }) })).json()) as { token: string }).token;
  owner = await login(DEMO_SELLER.code);
  other = await login("OTHER");
}, 60_000);

it("keeps a chat with its answers, for the person who asked only, until they delete it", async () => {
  const first = await ask({ question: questions.overdue });
  const next = await ask({ question: questions.disputes, chatId: first.chatId });
  expect(next.chatId).toBe(first.chatId);
  expect((await messages(first.chatId)).map((m) => [m.question, m.answer.topic])).toEqual([[questions.overdue, "overdue"], [questions.disputes, "disputes"]]);
  expect(await listAskChats(db, { sellerId: seller, memberId: 0 })).toMatchObject([{ id: first.chatId, title: questions.overdue }]);

  // Another business, and another person of the same business, cannot list, read, add to or delete it.
  expect((await call(`/chats/${first.chatId}`, other)).status).toBe(404);
  expect((await call("", other, { question: questions.overdue, chatId: first.chatId })).status).toBe(404);
  await call(`/chats/${first.chatId}/delete`, other, {});
  expect(await listAskChats(db, { sellerId: seller, memberId: 7 })).toEqual([]);
  expect(await messages(first.chatId)).toHaveLength(2);

  await call(`/chats/${first.chatId}/delete`, owner, {});
  expect((await call(`/chats/${first.chatId}`)).status).toBe(404);
  expect((await db.query("select 1 from ask_messages")).rows).toEqual([]);
});

it("answers the saved Hindi and Gujarati wording without asking Sarvam", async () => {
  sarvam.mockClear();
  for (const question of ["कितना ओवरड्यू है?", "मुझे किसे कॉल करना चाहिए?", "મારે કોને કૉલ કરવો જોઈએ?", "कुल कितना पैसा बाकी है।", "मुझे कितना पैसा लेना बाकी है?", "kitna paisa baki hai", "ગ્રાહકો પાસેથી કેટલા પૈસા લેવાના છે?"]) expect([question, (await ask({ question, lang: "hi" })).topic]).not.toEqual([question, "unknown"]);
  expect(sarvam).not.toHaveBeenCalled();
});

it("puts other wording into English and says what it was taken for; amounts still come from the records", async () => {
  sarvam.mockClear();
  english = "How much money is overdue?";
  const a = await ask({ question: "बताओ किन लोगों का पैसा अटका हुआ है" });
  expect(a).toMatchObject({ topic: "overdue", understood: "overdue" });
  const sent = JSON.parse(String((sarvam.mock.calls[0] as unknown as [string, RequestInit])[1].body));
  expect(sent).toEqual({ input: "बताओ किन लोगों का पैसा अटका हुआ है", source_language_code: "auto", target_language_code: "en-IN", model: "mayura:v1" });
  english = "Sing me a song";
  expect((await ask({ question: "मुझे गाना सुनाओ" })).status).toBe("unsupported");
});

it("turns a recording into text, and refuses what is not one", async () => {
  heard = " कितना बकाया है? ";
  expect(await (await speak(WEBM)).json()).toEqual({ text: "कितना बकाया है?" });
  const form = (sarvam.mock.calls.at(-1) as unknown as [string, RequestInit])[1].body as FormData;
  expect([form.get("language_code"), form.get("model"), (form.get("file") as File).type]).toEqual(["hi-IN", "saaras:v4", "audio/webm"]);
  const before = sarvam.mock.calls.length;
  expect((await speak(Buffer.from("not a recording"))).status).toBe(409);
  expect((await speak(Buffer.concat([WEBM, Buffer.alloc(1_600_000)]))).status).toBe(413);
  expect((await speak(WEBM, "fr")).status).toBe(400);
  expect((await speak(WEBM, "hi", "Bearer wrong")).status).toBe(401);
  expect(sarvam.mock.calls.length).toBe(before);
  heard = "";
  expect(await (await speak(WEBM)).json()).toMatchObject({ message: "No question was heard. Try again, or type it." });
});

it("stops at the spending limit, and stays off without permission to spend", async () => {
  status = 503;
  expect(await (await speak(WEBM)).json()).toMatchObject({ message: "Voice is not available now. Type your question." });
  status = 200; heard = "हाँ";
  // Half the day's limit is the most one business can use, also when it asks many times at once.
  await db.query("delete from provider_spend");
  const answers = await Promise.all(Array.from({ length: 40 }, () => speak(WEBM)));
  expect(answers.filter((r) => r.status === 200)).toHaveLength(31);
  expect((await speak(WEBM, "hi", other)).status).toBe(200);
  await db.query("insert into provider_spend (provider, request_id, business_day, reserved_micros, charged_micros) values ('sarvam', 'full', (now() at time zone 'Asia/Kolkata')::date, 250000, 250000)");
  const before = sarvam.mock.calls.length;
  expect((await speak(WEBM, "hi", other)).status).toBe(409);
  expect(sarvam.mock.calls.length).toBe(before);
  expect(createSpeech(db, providerConfig({ SARVAM_API_KEY: "k" } as unknown as NodeJS.ProcessEnv), {} as NodeJS.ProcessEnv)).toBeUndefined();
});
