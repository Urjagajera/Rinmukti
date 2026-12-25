import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeEach, expect, it } from "vitest";
import { fromPglite, migrate, mockGateway, setOwnerPin, upsertSeller, verifyAuditLog, type Db } from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src";

// M50: a fresh server for each test, so one test's wrong tries do not count in the next.
const START = new Date("2026-12-24T11:00:00+05:30");
let clock = START;
let db: Db;
let app: ReturnType<typeof createApp>;
let owner: string;
let other: string;
const opened: Db[] = [];
const call = async (token: string, method: string, path: string, body?: unknown) => {
  const r = await app.request(`/api/owner${path}`, { method, headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, ...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}) });
  return { status: r.status, body: (await r.json()) as any };
};
const invite = async (role = "ACCOUNTANT", token = owner) => (await call(token, "POST", "/team/invites", { role })).body;
const join = (code: string, change = {}) => call("", "POST", "/join", { code: "TAPI", invite: code, name: "Asha Rao", phone: "9876500001", pin: "739104", ...change });
const REFUSED = { error: "invite", message: "This invite does not work. Check both codes, or ask the owner for a new one." };

beforeEach(async () => {
  clock = START;
  db = fromPglite(new PGlite());
  opened.push(db);
  await migrate(db);
  app = createApp({ db, authSecret: new TextEncoder().encode("x".repeat(32)), gateway: mockGateway({ publicBaseUrl: "http://test" }), now: () => clock });
  for (const code of ["TAPI", "OTHER"]) await setOwnerPin(db, await upsertSeller(db, { ...DEMO_SELLER, code, udyamNumber: null }), "2468", `${code} Owner`);
  owner = (await call("", "POST", "/login", { code: "TAPI", pin: "2468" })).body.token;
  other = (await call("", "POST", "/login", { code: "OTHER", pin: "2468" })).body.token;
}, 60_000);
afterAll(async () => { for (const d of opened) await d.close(); });

it("lets one person join with their own details, in the role of the invite", async () => {
  const made = await invite();
  expect(made).toMatchObject({ role: "ACCOUNTANT", business: "TAPI", code: expect.stringMatching(/^[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}$/) });
  expect((await call(owner, "GET", "/team")).body.invites).toMatchObject([{ id: made.id, role: "ACCOUNTANT", by: "TAPI Owner" }]);
  const joined = await join(made.code.toLowerCase().replace("-", " "), { code: "tapi" }); // typed from paper
  expect(joined.status).toBe(200);
  expect((await call(joined.body.token, "GET", "/me")).body).toMatchObject({ code: "TAPI", memberName: "Asha Rao", role: "ACCOUNTANT", mustChangePin: false });
  expect((await call("", "POST", "/login", { code: "TAPI", phone: "9876500001", pin: "739104" })).status).toBe(200);
  const team = (await call(owner, "GET", "/team")).body;
  expect([team.invites, team.team.length]).toEqual([[], 1]);
  expect((await join(made.code, { phone: "9876500002" })).body).toEqual(REFUSED);
});

it("ignores a role sent by the person joining", async () => {
  const { code } = await invite("VIEWER");
  expect((await join(code, { role: "OWNER" })).status).toBe(400);
  const { token } = (await join(code)).body;
  expect((await call(token, "GET", "/me")).body.role).toBe("VIEWER");
  expect((await call(token, "POST", "/team/invites", { role: "OWNER" })).status).toBe(403);
});

it("gives a used, expired, cancelled, wrong or foreign code the same answer", async () => {
  const [used, expired, cancelled, foreign] = [await invite(), await invite(), await invite(), await invite("OWNER", other)];
  await join(used.code);
  expect((await call(owner, "POST", `/team/invites/${cancelled.id}/cancel`)).status).toBe(200);
  const tries = [used.code, cancelled.code, foreign.code, "AAAAA-AAAAA", "--"];
  for (const code of tries) expect(await join(code, { phone: "9876500009" })).toEqual({ status: 400, body: REFUSED });
  expect(await join(foreign.code, { code: "NOSUCH", phone: "9876500009" })).toEqual({ status: 400, body: REFUSED });
  clock = new Date(START.getTime() + 3 * 86_400_000);
  expect(await join(expired.code, { phone: "9876500009" })).toEqual({ status: 400, body: REFUSED });
  owner = (await call("", "POST", "/login", { code: "TAPI", pin: "2468" })).body.token;
  expect((await db.query("select 1 from members where phone = '+919876500009'")).rows).toEqual([]);
});

it("works until the last minute of its three days", async () => {
  const { code, expiresAt } = await invite();
  expect(expiresAt).toBe(new Date(START.getTime() + 3 * 86_400_000).toISOString());
  clock = new Date(START.getTime() + 3 * 86_400_000 - 60_000);
  expect((await join(code)).status).toBe(200);
});

it("makes one member when the same invite is used twice at once", async () => {
  const { code } = await invite();
  const results = await Promise.all([join(code), join(code, { phone: "9876500002", name: "Someone Else" })]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
  expect((await db.query("select 1 from members")).rows).toHaveLength(1);
});

it("keeps the invite usable after a mistake the person can fix", async () => {
  const { code } = await invite();
  for (const [change, status, text] of [[{ pin: "123456" }, 409, "easy to guess"], [{ pin: "12" }, 409, "6 to 8"], [{ phone: "12" }, 400, "10-digit"], [{ name: " " }, 400, "name"]] as const) {
    const r = await join(code, change);
    expect([r.status, r.body.message]).toEqual([status, expect.stringContaining(text)]);
  }
  await join((await invite()).code, { phone: "9876500005" });
  expect((await join(code, { phone: "9876500005" })).body.message).toContain("already belongs");
  expect((await join(code)).status).toBe(200);
});

it("stops guessing after ten tries, without stopping sign-ins", async () => {
  const { code } = await invite();
  for (let i = 0; i < 10; i++) expect((await join(`AAAAA-AAAA${i}`)).status).toBe(400);
  expect((await join(code)).status).toBe(429);
  expect((await call("", "POST", "/login", { code: "TAPI", pin: "2468" })).status).toBe(200);
  clock = new Date(START.getTime() + 11 * 60_000);
  expect((await join(code)).status).toBe(200);
});

it("keeps invites inside their business and stores no code", async () => {
  const made = await invite();
  expect((await call(other, "GET", "/team")).body.invites).toEqual([]);
  expect((await call(other, "POST", `/team/invites/${made.id}/cancel`)).status).toBe(404);
  const stored = JSON.stringify([(await db.query("select * from invites")).rows, (await db.query("select payload from audit_log")).rows]);
  expect(stored).not.toContain(made.code);
  expect(stored).not.toContain(made.code.replace("-", ""));
  expect(JSON.stringify((await call(owner, "GET", "/team")).body)).not.toContain(made.code);
  await join(made.code);
  expect((await db.query<any>("select actor, action from audit_log where action like 'team.%' order by seq")).rows).toEqual([
    { actor: "owner:TAPI", action: "team.invited" }, { actor: expect.stringMatching(/^member:\d+ Asha Rao$/), action: "team.joined" }]);
  expect((await verifyAuditLog(db)).ok).toBe(true);
});

it("cancels the open invites of an owner who is removed or loses the role", async () => {
  const second = (await join((await invite("OWNER")).code)).body.token;
  const theirs = await invite("OWNER", second);
  const mine = await invite("VIEWER");
  const { id } = (await call(owner, "GET", "/team")).body.team[0];
  await call(owner, "POST", `/team/${id}`, { role: "VIEWER" });
  expect((await join(theirs.code, { phone: "9876500007" })).body).toEqual(REFUSED);
  expect((await join(mine.code, { phone: "9876500007" })).status).toBe(200);
});

it("cancels the open invites of a co-owner whose PIN changes, and nobody else's", async () => {
  const second = (await join((await invite("OWNER")).code)).body.token;
  const theirs = await invite("OWNER", second);
  const mine = await invite("VIEWER");
  const changed = await call(second, "POST", "/me/pin", { current: "739104", next: "605182" });
  expect(changed.status).toBe(200);
  expect((await join(theirs.code, { phone: "9876500007" })).body).toEqual(REFUSED);
  const again = await invite("OWNER", changed.body.token);
  const { id } = (await call(owner, "GET", "/team")).body.team[0];
  expect((await call(owner, "POST", `/team/${id}/pin`, { pin: "482913" })).status).toBe(200);
  expect((await join(again.code, { phone: "9876500007" })).body).toEqual(REFUSED);
  expect((await join(mine.code, { phone: "9876500007" })).status).toBe(200);
});

it("limits how many invites can be open", async () => {
  for (let i = 0; i < 20; i++) await invite("VIEWER");
  expect((await call(owner, "POST", "/team/invites", { role: "VIEWER" })).status).toBe(409);
});
