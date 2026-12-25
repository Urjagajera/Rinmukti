import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  fromPglite, ingestInvoiceCsv, makePromise, migrate, mockGateway, proposePlan, reportDispute, reviewPlan, setOwnerPin, upsertSeller, type Db,
} from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src";
import { integrationStatus } from "../src/integrations";

// 00:10 on 24 December in India is still 23 December in UTC.
const NOW = new Date("2026-12-24T00:10:00+05:30");
const ASOF = "2026-12-24";
let db: Db;
let mine: number;
let app: ReturnType<typeof createApp>;
const tokens: Record<string, string> = {};
const ids: Record<string, number> = {};

const call = async (who: string, path: string, body?: unknown) => {
  const r = await app.request(path, {
    method: body ? "POST" : "GET", headers: { authorization: `Bearer ${tokens[who]}`, "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: r.status, body: (await r.json()) as any };
};
const notices = async (who = "TAPI") => (await call(who, "/api/owner/notices")).body;
const kinds = (items: any[]) => items.map((i) => `${i.kind} ${i.invoiceNumber} ${i.date}`);

beforeAll(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  app = createApp({ db, authSecret: new TextEncoder().encode("x".repeat(32)), gateway: mockGateway({ publicBaseUrl: "http://test" }), now: () => NOW });
  const head = "invoice_number,buyer_code,buyer_name,buyer_phone,buyer_language,buyer_city,invoice_date,due_date,amount,amount_paid,paid_on";
  const row = (n: string, due: string) => `${n},B1,Mehta Fabrics,+919876543210,en,Surat,2026-11-20,${due},1000,0,`;
  for (const code of ["TAPI", "OTHER"]) {
    const id = await upsertSeller(db, { ...DEMO_SELLER, code, udyamNumber: `UDYAM-TEST-${code}`, gstin: undefined });
    if (code === "TAPI") mine = id;
    await setOwnerPin(db, id, "8642");
    await ingestInvoiceCsv(db, id, "x.csv", [head, ...(code === "OTHER" ? [row("X1", "2026-12-24")] : [
      row("LATE", "2026-12-23"), row("TODAY", "2026-12-24"), row("WEEK", "2026-12-31"), row("FAR", "2027-01-01"),
      row("PROM", "2026-12-20"), row("PLAN", "2026-12-28"), row("DISP", "2026-12-22"), row("CALL", "2027-02-01"),
    ])].join("\n"), ASOF);
    const r = await app.request("/api/owner/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, pin: "8642" }) });
    tokens[code] = ((await r.json()) as { token: string }).token;
  }
  for (const r of (await db.query<{ id: number; n: string }>("select id::int, invoice_number as n from invoices where seller_id = $1", [mine])).rows) ids[r.n] = r.id;
  await db.query("update buyers set pay_token = 'token-agenda-token-agenda' where seller_id = $1", [mine]);
  await makePromise(db, "token-agenda-token-agenda", [ids.PROM!], "2026-12-27", NOW);
  const plan = await proposePlan(db, "token-agenda-token-agenda", ids.PLAN!, ["2026-12-26", "2027-01-05"], ["400", "600"], NOW);
  await reviewPlan(db, mine, plan.id, true, "", NOW);
  await reportDispute(db, "token-agenda-token-agenda", ids.DISP!, "Other", "Wrong colour sent", NOW);
  // 23:50 on 25 December in India.
  await db.query(
    "insert into voice_calls (invoice_id, consent_phone, language, scheduled_at, created_at) values ($1, '+919876543210', 'en', '2026-12-25T18:20:00Z', $2)", [ids.CALL, NOW]);
});
afterAll(() => db.close());

describe("notifications and calendar", () => {
  it("lists each matter once on its date in India", async () => {
    const n = await notices();
    expect(n.today).toBe(ASOF);
    expect(kinds(n.items)).toEqual([
      "bill LATE 2026-12-23", "bill TODAY 2026-12-24", "dispute DISP 2026-12-24", "call CALL 2026-12-25",
      "installment PLAN 2026-12-26", "promise PROM 2026-12-27", "bill WEEK 2026-12-31",
    ]);
    expect(n.items.find((i: any) => i.kind === "call").time).toBe("23:50");
    expect(n.items.find((i: any) => i.kind === "installment").amount).toBe(400);
    expect(n.unread).toBe(7);
  });

  it("keeps a read item read for that owner only, and can undo it", async () => {
    const key = (await notices()).items[1].key;
    expect((await call("TAPI", "/api/owner/notices/read", { keys: [key, "bill:999:made-up"], read: true })).status).toBe(200);
    expect((await notices()).items[1]).toMatchObject({ key, read: true });
    expect((await notices()).unread).toBe(6);
    expect((await notices("OTHER")).unread).toBe(1);
    await call("OTHER", "/api/owner/notices/read", { keys: [key], read: true }); // not theirs
    expect((await db.query("select 1 from notice_reads")).rows).toHaveLength(1);
    await call("TAPI", "/api/owner/notices/read", { keys: [key], read: false });
    expect((await notices()).unread).toBe(7);
  });

  it("shows a month, and opening it sends and changes nothing", async () => {
    const state = async () => (await db.query(
      `select (select count(*) from reminder_messages)::int m, (select count(*) from audit_log)::int a,
              (select string_agg(state, ',') from voice_calls) v, (select count(*) from notice_reads)::int r,
              (select string_agg(status || ':' || id, ',' order by id) from invoice_reminders) s`)).rows[0];
    const before = await state();
    const december = (await call("TAPI", "/api/owner/calendar")).body;
    expect(december).toMatchObject({ month: "2026-12", first: "2026-12-01", last: "2026-12-31" });
    expect(december.items).toHaveLength(7);
    expect(kinds((await call("TAPI", "/api/owner/calendar?month=2027-01")).body.items)).toEqual(["bill FAR 2027-01-01", "installment PLAN 2027-01-05"]);
    expect((await call("TAPI", "/api/owner/calendar?month=2027-02")).body).toMatchObject({ last: "2027-02-28" });
    expect((await call("TAPI", "/api/owner/calendar?month=2027-13")).status).toBe(400);
    expect(await state()).toEqual(before);
  });

  it("drops a bill once it is paid", async () => {
    await db.query("update invoices set status = 'paid', amount_paid = amount, paid_on = '2026-12-24' where id = any($1::bigint[])", [[ids.TODAY, ids.PROM, ids.PLAN, ids.CALL]]);
    expect(kinds((await notices()).items)).toEqual(["bill LATE 2026-12-23", "dispute DISP 2026-12-24", "bill WEEK 2026-12-31"]);
  });
});

describe("integration status", () => {
  const status = async (env: Record<string, string>) =>
    Object.fromEntries((await integrationStatus(db, mine, env)).map((i) => [i.area, i]));
  const secrets = {
    RAZORPAY_KEY_ID: "rzp_test_SECRETID", RAZORPAY_KEY_SECRET: "SECRETKEY", RAZORPAY_WEBHOOK_SECRET: "SECRETHOOK",
    AI_PROVIDER: "gemini", GEMINI_API_KEY: "SECRETGEMINI", VOICE_PROVIDER: "twilio", ALLOW_PAID_PROVIDERS: "on",
    TWILIO_ACCOUNT_SID: "AC" + "0".repeat(32), TWILIO_AUTH_TOKEN: "SECRETTWILIO", TWILIO_FROM_NUMBER: "+15005550006",
    TWILIO_ALLOWED_NUMBERS: "+919876500000", PUBLIC_BASE_URL: "https://secret-host.example", SCHEDULER_SECRET: "S".repeat(40),
    SUPABASE_POOLER_URL: "postgresql://u:SECRETPASS@x.pooler.supabase.com:5432/postgres",
  };

  it("reports the default setup as simulated, with nothing claimed as delivered", async () => {
    const s = await status({});
    expect([s.payments!.state, s.whatsapp!.state, s.voice!.state, s.ai!.state]).toEqual(["simulated", "simulated", "simulated", "disabled"]);
    expect((await status({ BACKGROUND_TIMERS: "off" })).schedule!.state).toBe("disabled");
  });

  it("calls settings alone unverified, and returns no secret", async () => {
    const s = await status(secrets);
    expect([s.payments!.state, s.voice!.state, s.ai!.state, s.schedule!.state]).toEqual(["unverified", "unverified", "unverified", "unverified"]);
    expect(Object.values(s).every((i) => i.lastSeen === null)).toBe(true);
    expect(JSON.stringify(s)).not.toMatch(/SECRET|\+91|\+1500|AC0000|SSSS|secret-host|pooler|postgres/);
  });

  it("reports missing credentials as failing without naming values", async () => {
    const s = await status({ RAZORPAY_KEY_ID: "rzp_test_SECRETID", AI_PROVIDER: "SECRETTYPO" });
    expect([s.payments!.state, s.ai!.state, s.voice!.state]).toEqual(["failing", "failing", "failing"]);
    expect(JSON.stringify(s)).not.toContain("SECRET");
  });

  it("notices a scheduler that ran, then went stale", async () => {
    await db.query("update scheduler_jobs set last_success = now(), last_finished = now(), next_due = now() + interval '1 minute'");
    expect((await status(secrets)).schedule).toMatchObject({ state: "configured", lastSeen: expect.any(String) });
    await db.query("update scheduler_jobs set next_due = now() - interval '1 hour' where job = 'reminders'");
    expect((await status(secrets)).schedule!.state).toBe("failing");
    expect((await status({ ...secrets, REMINDERS_SCHEDULE: "off" })).schedule!.state).toBe("configured");
  });

  it("counts only an answered Twilio call as working", async () => {
    const close = (reason: string) => db.query(
      "update voice_calls set delivery = 'twilio', state = 'closed', twilio_sid = 'CA1', attempted_at = now(), reason = $2 where invoice_id = $1", [ids.CALL, reason]);
    for (const status of ["busy", "failed", "no-answer", "canceled"]) {
      await close(`Twilio · ${status}`);
      expect([status, (await voiceStatus(secrets)).state]).toEqual([status, "unverified"]);
    }
    await close("Twilio · completed");
    expect(await voiceStatus(secrets)).toMatchObject({ state: "configured", lastSeen: expect.any(String) });
  });
  const voiceStatus = async (env: Record<string, string>) => (await status(env)).voice!;

  it("is only for a signed-in owner", async () => {
    expect((await app.request("/api/owner/integrations")).status).toBe(401);
    expect((await call("TAPI", "/api/owner/integrations")).body.integrations).toHaveLength(5);
  });
});
