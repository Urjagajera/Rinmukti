import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { fromPglite, hashPin, ingestCsv, migrate, mockGateway, razorpayGateway, recordAgencyIntimation, setContactPreference, signWebhook, type Db } from "@rinmukti/db";
import { generatePortfolio, toCsv } from "@rinmukti/seed";
import { createApp } from "../src";

const ist = (s: string) => new Date(`${s.replace(" ", "T")}:00+05:30`);
const NOW = ist("2027-01-05 11:00");
const SECRET = new TextEncoder().encode("x".repeat(32));
const portfolio = generatePortfolio(60, 9, "2026-12-28");

let db: Db;
let app: ReturnType<typeof createApp>;
let agentA: number;
let caseA: number;
let caseOther: number;
let borrowerA: { id: number; lat: number; lng: number };
let agencyId: number;

beforeEach(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  await ingestCsv(db, "a.csv", toCsv(portfolio.snapshot));
  agencyId = Number((await db.query<{ id: number }>(
    `insert into recovery_agencies (name, phone, grievance_officer_name, grievance_officer_phone, grievance_officer_email)
     values ('Agency', '+910000000001', 'GO', '+910000000002', 'go@example.com') returning id`,
  )).rows[0]!.id);
  const mk = async (code: string, pin: string) =>
    Number((await db.query<{ id: number }>(
      `insert into agents (agency_id, employee_code, full_name, phone, iibf_valid_until, engaged_on, pin_hash)
       values ($1, $2, $2, '+910000000009', '2028-12-31', '2026-01-01', $3) returning id`,
      [agencyId, code, hashPin(pin)],
    )).rows[0]!.id);
  agentA = await mk("AG-A", "2468");
  const agentB = await mk("AG-B", "1357");
  const cases = await db.query<Record<string, unknown>>(
    `select c.id, b.id as bid, b.latitude, b.longitude from cases c join loan_accounts la on la.id = c.loan_account_id
       join borrowers b on b.id = la.borrower_id order by c.id limit 2`,
  );
  caseA = Number(cases.rows[0]!.id);
  borrowerA = { id: Number(cases.rows[0]!.bid), lat: Number(cases.rows[0]!.latitude), lng: Number(cases.rows[0]!.longitude) };
  caseOther = Number(cases.rows[1]!.id);
  await db.query("update cases set assigned_agent_id = $2 where id = $1", [caseA, agentA]);
  await db.query("update cases set assigned_agent_id = $2 where id = $1", [caseOther, agentB]);
  await recordAgencyIntimation(db, caseA, { agencyId, channel: "SMS", sentAt: ist("2027-01-03 10:00") }, "system");
  app = createApp({ db, authSecret: SECRET, now: () => NOW, gateway: mockGateway({ publicBaseUrl: "http://test.local" }) });
});

async function login(code = "AG-A", pin = "2468") {
  const r = await app.request("/api/agent/login", { method: "POST", body: JSON.stringify({ employeeCode: code, pin }) });
  return { status: r.status, body: (await r.json()) as { token: string } };
}
async function call(path: string, token: string, body?: unknown) {
  const r = await app.request(path, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: (await r.json()) as Record<string, any> };
}
const checkIn = (over: Record<string, unknown> = {}) => ({
  clientActionId: randomUUID(),
  caseId: caseA,
  at: NOW.toISOString(),
  lat: borrowerA.lat + 0.001,
  lng: borrowerA.lng,
  accuracyMeters: 12,
  mocked: false,
  place: "CHOSEN_PLACE",
  capturedOffline: false,
  ...over,
});

describe("sign-in", () => {
  it("issues a token for the right PIN and refuses a wrong one", async () => {
    expect((await login()).status).toBe(200);
    expect((await login("AG-A", "0000")).status).toBe(401);
    expect((await login("NOBODY", "2468")).status).toBe(401);
  });

  it("rejects requests without a valid token", async () => {
    expect((await call("/api/agent/worklist", "garbage")).status).toBe(401);
  });
});

describe("worklist and access", () => {
  it("shows only the agent's cases, with the phone masked", async () => {
    const { body: { token } } = await login();
    const w = await call("/api/agent/worklist", token);
    expect(w.status).toBe(200);
    expect(w.body.items.map((i: any) => i.caseId)).toEqual([caseA]);
    expect(w.body.items[0].phoneMasked).toMatch(/^\+91 ••••••\d{4}$/);
    expect(JSON.stringify(w.body)).not.toMatch(/"phone":/);
    expect(w.body.items[0].compliance.agencyIntimationSentAt).toBeTruthy();
    expect(w.body.policy.contactHours).toEqual({ start: "08:00", end: "19:00" });
  });

  it("refuses another agent's case", async () => {
    const { body: { token } } = await login();
    expect((await call(`/api/agent/cases/${caseOther}/history`, token)).status).toBe(403);
    expect((await call("/api/agent/check-ins", token, checkIn({ caseId: caseOther }))).status).toBe(403);
  });
});

describe("check-in", () => {
  it("records a visit near the address with high confidence", async () => {
    const { body: { token } } = await login();
    const r = await call("/api/agent/check-ins", token, checkIn());
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ confidence: "HIGH", needsReview: false, replayed: false });
    expect(r.body.decision.allowed).toBe(true);
  });

  it("the same action sent twice is recorded once", async () => {
    const { body: { token } } = await login();
    const body = checkIn();
    const first = await call("/api/agent/check-ins", token, body);
    const again = await call("/api/agent/check-ins", token, body);
    expect(again.status).toBe(200);
    expect(again.body.replayed).toBe(true);
    expect(again.body.visitId).toBe(first.body.visitId);
    const n = await db.query<{ n: number }>("select count(*)::int as n from visits");
    expect(n.rows[0]!.n).toBe(1);
  });

  it("concurrent duplicates still produce one visit", async () => {
    const { body: { token } } = await login();
    const body = checkIn();
    await Promise.all([1, 2, 3].map(() => call("/api/agent/check-ins", token, body)));
    const n = await db.query<{ n: number }>("select count(*)::int as n from visits");
    expect(n.rows[0]!.n).toBe(1);
  });

  it("online and blocked: no visit is recorded and the agent sees why", async () => {
    const { body: { token } } = await login();
    await setContactPreference(db, borrowerA.id, { chosenPlace: "Shop", source: "borrower_page" }, "b");
    const r = await call("/api/agent/check-ins", token, checkIn({ place: "RESIDENCE" }));
    expect(r.body.decision.allowed).toBe(false);
    expect(r.body.decision.blockedBy).toEqual(["VISIT_PLACE"]);
    expect(r.body.visitId).toBeNull();
  });

  it("queued offline and the server disagrees: visit kept and flagged for review", async () => {
    const { body: { token } } = await login();
    const r = await call("/api/agent/check-ins", token, checkIn({ at: ist("2027-01-04 19:30").toISOString(), capturedOffline: true }));
    expect(r.body.decision.blockedBy).toEqual(["CONTACT_HOURS"]);
    expect(r.body.visitId).not.toBeNull();
    expect(r.body.needsReview).toBe(true);
  });

  it("a mocked location is low confidence and needs review", async () => {
    const { body: { token } } = await login();
    const r = await call("/api/agent/check-ins", token, checkIn({ mocked: true }));
    expect(r.body).toMatchObject({ confidence: "LOW", needsReview: true });
    expect(r.body.flags[0].code).toBe("MOCK_LOCATION");
  });
});

describe("calls and notes", () => {
  it("reveals the number only when the gate allows the call", async () => {
    const { body: { token } } = await login();
    const ok = await call("/api/agent/contact-requests", token,
      { clientActionId: randomUUID(), caseId: caseA, channel: "CALL", target: "BORROWER", at: NOW.toISOString() });
    expect(ok.body.dialNumber).toMatch(/^\+91\d{10}$/);
    const late = await call("/api/agent/contact-requests", token,
      { clientActionId: randomUUID(), caseId: caseA, channel: "CALL", target: "BORROWER", at: ist("2027-01-05 20:00").toISOString() });
    expect(late.body.decision.allowed).toBe(false);
    expect(late.body.dialNumber).toBeNull();
  });

  it("saves typed and voice notes with timestamps, once each", async () => {
    const { body: { token } } = await login();
    const typed = { clientActionId: randomUUID(), caseId: caseA, at: NOW.toISOString(), language: "gu", text: "Pagaar 10 tarikhe aavshe, tyare bharish" };
    expect((await call("/api/agent/notes", token, typed)).body.transcriptStatus).toBe("typed");
    expect((await call("/api/agent/notes", token, typed)).body.replayed).toBe(true);
    const voice = { clientActionId: randomUUID(), caseId: caseA, at: NOW.toISOString(), language: "hi",
      audioBase64: Buffer.from("fake-audio").toString("base64"), audioMime: "audio/m4a", audioSeconds: 12.5 };
    expect((await call("/api/agent/notes", token, voice)).body.transcriptStatus).toBe("pending");
    const hist = await call(`/api/agent/cases/${caseA}/history`, token);
    expect(hist.body.history.filter((h: any) => h.kind === "note")).toHaveLength(2);
  });

  it("rejects malformed input", async () => {
    const { body: { token } } = await login();
    expect((await call("/api/agent/check-ins", token, checkIn({ lat: 999 }))).status).toBe(400);
    expect((await call("/api/agent/notes", token, { clientActionId: "not-a-uuid", caseId: caseA, at: NOW.toISOString(), language: "gu", text: "x" })).status).toBe(400);
  });
});

describe("payments through the API", () => {
  it("agent creates a QR link once per action id, borrower pays, receipt page opens", async () => {
    const { body: { token } } = await login();
    const req = { clientActionId: randomUUID(), caseId: caseA, amountPaise: 150000 };
    const first = await call("/api/agent/payment-links", token, req);
    expect(first.status).toBe(201);
    const again = await call("/api/agent/payment-links", token, req);
    expect(again.body).toMatchObject({ replayed: true, id: first.body.id });

    const path = new URL(first.body.shortUrl).pathname;
    const checkout = await app.request(path);
    expect(await checkout.text()).toContain("TEST MODE");
    const paid = await app.request(`${path}/pay`, { method: "POST" });
    expect(paid.status).toBe(303);
    const receipt = await app.request(paid.headers.get("location")!);
    expect(await receipt.text()).toMatch(/PAYMENT CONFIRMED[\s\S]*RNM-\d{4}-\d{6}/);

    const replay = await app.request(`${path}/replay?mode=same`, { method: "POST" });
    expect(await replay.text()).toMatch(/duplicate_event[\s\S]*Payments posted for this link: 1/);
    const replay2 = await app.request(`${path}/replay?mode=new-event-id`, { method: "POST" });
    expect(await replay2.text()).toMatch(/duplicate_payment[\s\S]*Payments posted for this link: 1/);

    const p = await call(`/api/agent/cases/${caseA}/payments`, token);
    expect(p.body.receipts).toHaveLength(1);
  });

  it("an unknown receipt token is a 404, and the Razorpay webhook is off without keys", async () => {
    expect((await app.request(`/r/${"0".repeat(32)}`)).status).toBe(404);
    expect((await app.request("/webhooks/razorpay", { method: "POST", body: "{}" })).status).toBe(404);
  });
});

describe("Razorpay webhook route", () => {
  it("accepts a correctly signed event once and rejects a bad signature", async () => {
    const rzp = razorpayGateway({ keyId: "rzp_test_x", keySecret: "unused", webhookSecret: "whsec_test_123" });
    const rApp = createApp({ db, authSecret: SECRET, now: () => NOW, gateway: rzp });
    await db.query(
      `insert into payment_links (case_id, provider, provider_link_id, reference_id, amount_paise, created_by, expires_at)
       values ($1, 'razorpay', 'plink_TEST1', 'RNM-T1', 50000, 'test', now() + interval '1 day')`,
      [caseA],
    );
    const body = JSON.stringify({
      entity: "event", event: "payment_link.paid", created_at: 1798000000,
      payload: {
        payment_link: { entity: { id: "plink_TEST1", amount: 50000, status: "paid" } },
        payment: { entity: { id: "pay_TEST1", amount: 50000, currency: "INR", status: "captured", method: "card", created_at: 1798000000 } },
      },
    });
    const send = (sig: string, eventId = "evt_T1") =>
      rApp.request("/webhooks/razorpay", {
        method: "POST",
        headers: { "content-type": "application/json", "x-razorpay-signature": sig, "x-razorpay-event-id": eventId },
        body,
      });
    expect((await send("0".repeat(64))).status).toBe(400);
    const ok = await send(signWebhook(body, "whsec_test_123"));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ outcome: "processed" });
    expect(await (await send(signWebhook(body, "whsec_test_123"))).json()).toEqual({ outcome: "duplicate_event" });
  });
});

describe("promises and disputes from the app", () => {
  const inDays = (n: number) => new Date(NOW.getTime() + n * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10);

  it("records a promise once per action id and shows it on the worklist", async () => {
    const { body: { token } } = await login();
    const req = { clientActionId: randomUUID(), caseId: caseA, amountPaise: 250_000, promisedDate: inDays(5), source: "field_visit" };
    const first = await call("/api/agent/promises", token, req);
    expect(first.status).toBe(201);
    expect((await call("/api/agent/promises", token, req)).body.replayed).toBe(true);
    const w = await call("/api/agent/worklist", token);
    expect(w.body.items[0].openPromise).toEqual({ amountPaise: 250_000, promisedDate: inDays(5) });
  });

  it("explains why a promise is refused", async () => {
    const { body: { token } } = await login();
    const r = await call("/api/agent/promises", token,
      { clientActionId: randomUUID(), caseId: caseA, amountPaise: 250_000, promisedDate: inDays(60), source: "call" });
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/more than 30 days/);
  });

  it("a dispute puts the case on hold and blocks further calls", async () => {
    const { body: { token } } = await login();
    const d = await call("/api/agent/disputes", token,
      { clientActionId: randomUUID(), caseId: caseA, reason: "ALREADY_PAID", note: "Paid cash at branch on 2 Jan" });
    expect(d.status).toBe(201);
    expect(d.body.owner).toBe("L2_MANAGER");
    const c = await call("/api/agent/contact-requests", token,
      { clientActionId: randomUUID(), caseId: caseA, channel: "CALL", target: "BORROWER", at: NOW.toISOString() });
    expect(c.body.decision.blockedBy).toContain("DISPUTE_HOLD");
  });
});
