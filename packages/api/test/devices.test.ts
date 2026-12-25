import { PGlite } from "@electric-sql/pglite";
import { deviceName } from "@rinmukti/core";
import { decodeJwt, SignJWT } from "jose";
import { afterAll, beforeAll, expect, it } from "vitest";
import { addMember, fromPglite, migrate, mockGateway, setOwnerPin, upsertSeller, verifyAuditLog, type Db } from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src";

// M56: "I lost my phone. Can I sign it out without locking my accountant out?"
const UA = {
  phone: "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
  laptop: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0",
};
const secret = new TextEncoder().encode("x".repeat(32));
let clock = new Date();
let db: Db;
let app: ReturnType<typeof createApp>;
let seller: number;
const call = async (token: string, path: string, body?: unknown, ua: string = UA.laptop) => {
  const r = await app.request(`/api/owner${path}`, {
    method: body ? "POST" : "GET", headers: { "content-type": "application/json", "user-agent": ua, authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: r.status, body: (await r.json()) as any };
};
const login = async (ua: string, pin = "2468", phone?: string, code = "TAPI") => (await call("", "/login", { code, pin, ...(phone ? { phone } : {}) }, ua)).body.token as string;
const devices = async (token: string) => (await call(token, "/me/devices")).body.devices as Array<{ id: string; device: string; here: boolean; lastSeen: string }>;
const alive = async (...tokens: string[]) => Promise.all(tokens.map(async (t) => (await call(t, "/me")).status === 200));
const ACC = "9876500001";

beforeAll(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  app = createApp({ db, authSecret: secret, gateway: mockGateway({ publicBaseUrl: "http://test" }), now: () => clock });
  for (const code of ["TAPI", "OTHER"]) {
    const id = await upsertSeller(db, { ...DEMO_SELLER, code, udyamNumber: null });
    if (code === "TAPI") seller = id;
    await setOwnerPin(db, id, "2468", "First Owner");
  }
  const owner = await login(UA.laptop);
  await addMember(db, seller, { name: "Asha", phone: `+91${ACC}`, role: "ACCOUNTANT", pin: "482913" }, { actor: "owner:TAPI", memberId: 0, version: 0, signIn: decodeJwt(owner).jti! }, clock);
  const first = await login(UA.laptop, "482913", ACC);
  await call(first, "/me/pin", { current: "482913", next: "739104" });
  await call(owner, "/me/signout", {});
});
afterAll(() => db.close());

it("signs out the lost phone only", async () => {
  const [phone, laptop, accountant] = [await login(UA.phone), await login(UA.laptop), await login(UA.phone, "739104", ACC)];
  const list = await devices(laptop);
  expect(list.map((d) => [d.device, d.here]).sort()).toEqual([["Chrome, Android phone", false], ["Edge, Windows computer", true]]);
  const lost = list.find((d) => !d.here)!;
  expect((await call(laptop, `/me/devices/${lost.id}/end`, {})).status).toBe(200);
  expect(await alive(phone, laptop, accountant)).toEqual([false, true, true]);
  expect(await devices(laptop)).toHaveLength(1);
  expect((await call(laptop, `/me/devices/${lost.id}/end`, {})).status).toBe(404); // twice
  expect(await alive(await login(UA.phone))).toEqual([true]); // the PIN still works, as the page says
  const log = (await db.query<{ payload: unknown }>("select payload from audit_log where action = 'session.ended' order by seq desc limit 1")).rows[0];
  expect(log).toEqual({ payload: { devices: ["Chrome, Android phone"] } });
});

it("keeps a person to their own devices and recovery details", async () => {
  const [owner, accountant, other] = [await login(UA.laptop), await login(UA.phone, "739104", ACC), await login(UA.laptop, "2468", undefined, "OTHER")];
  const mine = (await devices(owner)).find((d) => d.here)!.id;
  for (const token of [accountant, other]) {
    expect((await call(token, `/me/devices/${mine}/end`, {})).status).toBe(404);
    expect((await devices(token)).some((d) => d.id === mine)).toBe(false);
    await call(token, "/me/devices/end-others", {});
  }
  expect((await call(owner, `/me/devices/${(await devices(accountant))[0]!.id}/end`, {})).status).toBe(404); // not even an owner
  expect(await alive(owner, accountant, other)).toEqual([true, true, true]);
  expect((await call(owner, "/me/devices")).body).toMatchObject({ phone: null, recoveryCode: false });
  expect((await call(accountant, "/me/devices")).body).toMatchObject({ phone: `+91${ACC}`, recoveryCode: null });
  expect((await call(owner, "/me/devices/not-an-id/end", {})).status).toBe(400);
});

it("really ends a sign-in on sign out, and every other one on request", async () => {
  const [a, b, c] = [await login(UA.phone), await login(UA.laptop), await login(UA.laptop)];
  await call(a, "/me/signout", {});
  expect(await alive(a, b, c)).toEqual([false, true, true]);
  expect((await call(b, "/me/devices/end-others", {})).body.ended).toBeGreaterThan(0);
  expect(await alive(b, c)).toEqual([true, false]);
  expect(await devices(b)).toHaveLength(1);
});

it("changes the owner's PIN without touching the team", async () => {
  const [phone, laptop, accountant] = [await login(UA.phone), await login(UA.laptop), await login(UA.phone, "739104", ACC)];
  expect((await call(laptop, "/me/pin", { current: "0000", next: "582017" })).status).toBe(400);
  expect((await call(laptop, "/me/pin", { current: "2468", next: "123456" })).status).toBe(409);
  // Whoever knew the old PIN could have made these.
  expect((await call(laptop, "/recovery-code", { pin: "2468" })).status).toBe(200);
  const invite = (await call(laptop, "/team/invites", { role: "OWNER" })).body;
  const { token } = (await call(laptop, "/me/pin", { current: "2468", next: "582017" })).body;
  expect((await call(token, "/me/devices")).body.recoveryCode).toBe(false);
  expect((await call(token, "/team")).body.invites).toEqual([]);
  expect((await call("", "/join", { business: "TAPI", code: invite.code, name: "X", phone: "9876500077", pin: "739155" })).status).toBeGreaterThanOrEqual(400);
  expect(await alive(phone, laptop, token, accountant)).toEqual([false, false, true, true]);
  expect(await devices(token)).toMatchObject([{ here: true }]);
  expect(await login(UA.phone)).toBeUndefined();
  for (let i = 0; i < 10; i++) await call(token, "/me/pin", { current: "0000", next: "602815" });
  expect((await call(token, "/me/pin", { current: "582017", next: "602815" })).status).toBe(429);
  // One business's wrong tries do not use up another's.
  expect((await call(await login(UA.laptop, "2468", undefined, "OTHER"), "/me/pin", { current: "2468", next: "602815" })).status).toBe(200);
});

it("refuses a token that is not on the list, and shows recent use", async () => {
  const old = await new SignJWT({ role: "owner", version: 1 }).setProtectedHeader({ alg: "HS256" }).setSubject(String(seller)).setExpirationTime("1h").sign(secret);
  expect(await alive(old)).toEqual([false]);
  const token = await login(UA.laptop, "582017");
  const before = (await devices(token)).find((d) => d.here)!.lastSeen;
  clock = new Date(clock.getTime() + 10 * 60_000);
  await call(token, "/me");
  expect((await devices(token)).find((d) => d.here)!.lastSeen > before).toBe(true);
  expect((await verifyAuditLog(db)).ok).toBe(true);
});

it("names a device from known words only", () => {
  expect([
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0 Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0",
    "Mozilla/5.0 (Linux; Android 14; SM-X200) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0 Safari/537.36",
    "<script>alert(1)</script>", undefined,
  ].map(deviceName)).toEqual(["Safari, iPhone", "Chrome, iPhone", "Firefox, Mac", "Samsung Internet, Android tablet", "Unknown device", "Unknown device"]);
});
