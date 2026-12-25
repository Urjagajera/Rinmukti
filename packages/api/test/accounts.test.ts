import { PGlite } from "@electric-sql/pglite";
import { decodeJwt } from "jose";
import { afterAll, beforeAll, expect, it } from "vitest";
import { addMember, createInvite, resetMemberPin, fromPglite, migrate, mockGateway, setOwnerPin, upsertSeller, verifyAuditLog, type Db } from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src";
import { hostingSettings } from "../src/hosting";

// M46: registration, recovery and sessions.
let clock = new Date("2026-12-24T11:00:00+05:30");
let db: Db;
let app: ReturnType<typeof createApp>;
let closed: ReturnType<typeof createApp>;
const call = async (path: string, opts: { body?: unknown; token?: string; on?: typeof app } = {}) => {
  const r = await (opts.on ?? app).request(path, {
    method: opts.body ? "POST" : "GET",
    headers: { "content-type": "application/json", ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}) },
    ...(opts.body ? { body: JSON.stringify(opts.body) } : {}),
  });
  return { status: r.status, body: (await r.json()) as any };
};
const business = (code: string, change = {}) => ({
  code, legalName: "Asha Textiles", ownerName: "Asha", city: "Surat", state: "Gujarat", enterpriseSize: "MICRO", isTrader: false, pin: "739104", ...change,
});

beforeAll(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  const base = { db, authSecret: new TextEncoder().encode("x".repeat(32)), gateway: mockGateway({ publicBaseUrl: "http://test" }), now: () => clock };
  app = createApp({ ...base, registration: true });
  closed = createApp(base);
  await setOwnerPin(db, await upsertSeller(db, DEMO_SELLER), "2468");
});
afterAll(() => db.close());

it("registers a business into its own empty overview, then takes its first bill", async () => {
  const r = await call("/api/owner/register", { body: business("asha") });
  expect(r.status).toBe(200);
  expect(r.body.recoveryCode).toMatch(/^([A-HJKMNP-Z2-9]{5}-){3}[A-HJKMNP-Z2-9]{5}$/);
  const token = r.body.token;
  expect((await call("/api/owner/overview", { token })).body).toMatchObject({ hasBills: false, summary: { outstanding: 0, openInvoices: 0 } });
  for (const page of ["receivables", "buyers", "tasks", "cash", "cash-cycle", "credit", "notices", "calendar", "settings", "briefing", "activity".replace("activity", "payments")])
    expect([page, (await call(`/api/owner/${page}`, { token })).status]).toEqual([page, 200]);
  const csv = "Bill No,Party Name,Bill Date,Due Date,Amount\nB-1,Mehta Fabrics,2026-12-01,2027-01-01,5000\n";
  const up = await call("/api/owner/invoices/import", { token, body: { fileName: "first.csv", data: Buffer.from(csv).toString("base64") } });
  expect(up.body.invoicesCreated).toBe(1);
  expect((await call("/api/owner/overview", { token })).body).toMatchObject({ hasBills: true, summary: { outstanding: 5000 } });
  const demo = await call("/api/owner/login", { body: { code: "TAPI", pin: "2468" } });
  expect((await call("/api/owner/buyers", { token: demo.body.token })).body.buyers).toEqual([]);
});

it("refuses a taken code without touching the existing business", async () => {
  const taken = await call("/api/owner/register", { body: business("TAPI", { legalName: "Impostor" }) });
  expect(taken.status).toBe(409);
  const row = (await db.query("select legal_name, session_version from sellers where code = 'TAPI'")).rows[0];
  expect(row).toEqual({ legal_name: DEMO_SELLER.legalName, session_version: 0 });
  expect((await call("/api/owner/login", { body: { code: "TAPI", pin: "2468" } })).status).toBe(200);

  const udyamNumber = "UDYAM-GJ-01-1234567";
  expect((await call("/api/owner/register", { body: business("UDY1", { udyamNumber }) })).status).toBe(200);
  expect((await call("/api/owner/register", { body: business("UDY2", { udyamNumber }) })).body.message).toContain("Udyam");
});

it("refuses weak PINs and bad fields with a sentence the owner can act on", async () => {
  for (const pin of ["2468", "111111", "123456", "987654", "12345a"]) {
    const r = await call("/api/owner/register", { body: business("WEAK", { pin }) });
    expect([pin, r.status]).toEqual([pin, 409]);
  }
  expect((await call("/api/owner/register", { body: business("a b") })).body.message).toContain("Business code");
  expect((await call("/api/owner/register", { body: business("BADU", { udyamNumber: "123" }) })).body.message).toContain("Udyam");
  expect((await db.query("select 1 from sellers where code in ('WEAK', 'BADU')")).rows).toEqual([]);
});

it("stays closed unless the server allows it", async () => {
  expect((await call("/api/owner/register", { on: closed })).body).toEqual({ open: false });
  expect((await call("/api/owner/register", { on: closed, body: business("NOPE") })).status).toBe(403);
  const hosted = { K_SERVICE: "x", DATABASE_URL: "postgresql://x/y", AUTH_SECRET: "x".repeat(32), PUBLIC_BASE_URL: "https://a.example" };
  expect(hostingSettings(hosted).registration).toBe(false);
  expect(hostingSettings({ ...hosted, ALLOW_REGISTRATION: "on" }).registration).toBe(true);
  expect(hostingSettings({}).registration).toBe(true);
});

it("recovers a lost PIN once, ends old sign-ins and replaces the code", async () => {
  const made = (await call("/api/owner/register", { body: business("LOST") })).body;
  expect((await call("/api/owner/recover", { body: { code: "LOST", recoveryCode: "WRONG-WRONG-WRONG-WRONG" } })).status).toBe(401);
  // Typed from paper: lower case, no dashes.
  const { reset } = (await call("/api/owner/recover", { body: { code: "lost", recoveryCode: made.recoveryCode.toLowerCase().replaceAll("-", " ") } })).body;
  expect((await call("/api/owner/me", { token: reset })).status).toBe(401); // a recovery link is not a sign-in
  expect((await call("/api/owner/recover/pin", { body: { reset: made.token, pin: "582017" } })).status).toBe(401); // nor the reverse
  const done = await call("/api/owner/recover/pin", { body: { reset, pin: "582017" } });
  expect(done.status).toBe(200);
  expect((await call("/api/owner/me", { token: made.token })).status).toBe(401);
  expect((await call("/api/owner/me", { token: done.body.token })).status).toBe(200);
  expect((await call("/api/owner/recover/pin", { body: { reset, pin: "602815" } })).status).toBe(409); // used
  expect((await call("/api/owner/recover", { body: { code: "LOST", recoveryCode: made.recoveryCode } })).status).toBe(401); // replaced
  expect((await call("/api/owner/login", { body: { code: "LOST", pin: "739104" } })).status).toBe(401);
  expect((await call("/api/owner/login", { body: { code: "LOST", pin: "582017" } })).status).toBe(200);

  const { reset: late } = (await call("/api/owner/recover", { body: { code: "LOST", recoveryCode: done.body.recoveryCode } })).body;
  clock = new Date(clock.getTime() + 16 * 60_000);
  expect((await call("/api/owner/recover/pin", { body: { reset: late, pin: "602815" } })).body.error).toBe("expired");
});

it("limits guesses at recovery codes, and offers no recovery without one", async () => {
  const guess = () => call("/api/owner/recover", { body: { code: "TAPI", recoveryCode: "AAAAA" } });
  for (let i = 0; i < 10; i++) expect((await guess()).status).toBe(401);
  expect((await guess()).status).toBe(429);
  expect((await call("/api/owner/login", { body: { code: "TAPI", pin: "2468" } })).status).toBe(200); // sign-in is separate
});

it("gives a signed-in owner a new recovery code only with the PIN", async () => {
  const { token } = (await call("/api/owner/login", { body: { code: "TAPI", pin: "2468" } })).body;
  expect((await call("/api/owner/recovery-code", { body: { pin: "2468" } })).status).toBe(401);
  expect((await call("/api/owner/recovery-code", { token, body: { pin: "0000" } })).status).toBe(400);
  const made = await call("/api/owner/recovery-code", { token, body: { pin: "2468" } });
  expect(made.status).toBe(200);
  const stored = (await db.query<{ h: string }>("select recovery_hash as h from sellers where code = 'TAPI'")).rows[0]!.h;
  expect(stored).not.toContain(made.body.recoveryCode);
  expect(JSON.stringify((await db.query("select payload from audit_log")).rows)).not.toContain(made.body.recoveryCode);
  expect((await verifyAuditLog(db)).ok).toBe(true);
});

it("shuts out whoever used the old PIN when the owner recovers", async () => {
  const made = (await call("/api/owner/register", { body: business("TAKEN") })).body;
  const add = (role: string, phone: string) => call("/api/owner/team", { token: made.token, body: { name: "Some One", phone, role, pin: "482913" } });
  await add("OWNER", "9876500011");
  await add("ACCOUNTANT", "9876500012");
  const enter = async (phone: string) => (await call("/api/owner/login", { body: { code: "TAKEN", phone, pin: "482913" } })).body.token;
  const [intruder, accountant] = [await enter("9876500011"), await enter("9876500012")];
  const invite = (await call("/api/owner/team/invites", { token: made.token, body: { role: "OWNER" } })).body.code;

  const { reset } = (await call("/api/owner/recover", { body: { code: "TAKEN", recoveryCode: made.recoveryCode } })).body;
  const done = (await call("/api/owner/recover/pin", { body: { reset, pin: "582017" } })).body;
  expect(done.reviewTeam).toBe(true);
  for (const token of [intruder, accountant]) expect((await call("/api/owner/me", { token })).status).toBe(401);
  expect([await enter("9876500011"), await enter("9876500012")]).toEqual([undefined, undefined]); // PINs someone else may know
  const { team } = (await call("/api/owner/team", { token: done.token })).body;
  expect(team.map((m: { needsPin: boolean }) => m.needsPin)).toEqual([true, true]);
  await call(`/api/owner/team/${team[1].id}/pin`, { token: done.token, body: { pin: "482913" } });
  expect((await call("/api/owner/me", { token: await enter("9876500012") })).body).toMatchObject({ role: "ACCOUNTANT", mustChangePin: true });
  expect((await call("/api/owner/join", { body: { code: "TAKEN", invite, name: "Some One", phone: "9876500013", pin: "739104" } })).body.error).toBe("invite");
  // A request that was let in before the recovery and runs after it
  const { id } = (await db.query<{ id: number }>("select id::int from sellers where code = 'TAKEN'")).rows[0]!;
  const stale = [{ actor: "owner:TAKEN", memberId: 0, version: 0, signIn: decodeJwt(made.token).jti! }, { actor: "member", memberId: team[0].id, version: 0, signIn: decodeJwt(intruder).jti! }];
  for (const by of stale) {
    await expect(createInvite(db, id, "OWNER", "digest", by, clock)).rejects.toThrow("signed out");
    await expect(addMember(db, id, { name: "Late", phone: "+919876500014", role: "OWNER", pin: "482913" }, by, clock)).rejects.toThrow("signed out");
    await expect(resetMemberPin(db, id, team[0].id, "482913", by, clock)).rejects.toThrow("signed out");
  }
});
