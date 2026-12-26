/** M66: phone alerts say nothing about a bill, come once, and stop with the sign-in. No push company is contacted. */
import { createPublicKey } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { jwtVerify } from "jose";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { addMember, fromPglite, migrate, mockGateway, removeMember, sendAlerts, setOwnerPin, upsertSeller, type Db } from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src/app";
import { webPush } from "../src/push";

const gateway = mockGateway({ publicBaseUrl: "http://test" }), secret = new Uint8Array(32).fill(7);
const HOUR = 3_600_000, noon = new Date("2026-12-24T12:00:00+05:30");
const carrier = vi.fn(async (_url: unknown, _init?: RequestInit) => new Response(null, { status: status }));
const push = webPush(secret, "https://app.test", carrier as never);
const phone = (n: string) => `https://fcm.googleapis.com/fcm/send/${n}`;
let status = 201, clock = noon, db: Db, app: ReturnType<typeof createApp>, seller: number, buyer: number, member: number;

const signIn = async (body: object = {}) => ((await (await app.request("/api/owner/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: "TAPI", pin: "2468", ...body }) })).json()) as { token: string }).token;
const call = async (token: string, path: string, body?: object) => {
  const r = await app.request(`/api/owner${path}`, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: (await r.json()) as any };
};
const on = (token: string, name: string, hours = { from: 9, to: 19 }) => call(token, "/me/alerts", { endpoint: phone(name), ...hours });
const bill = async (number: string, due: string) => (await db.query<{ id: number }>(
  `insert into invoices (seller_id, buyer_id, invoice_number, invoice_date, acceptance_date, due_date, amount) values ($1, $2, $3, '2026-12-01', '2026-12-01', $4, 1234) returning id::int`, [seller, buyer, number, due])).rows[0]!.id;
/** Who got an alert in this run. */
const run = async (at = clock) => { carrier.mockClear(); const failed = await sendAlerts(db, at, push); return { failed, to: carrier.mock.calls.map(([u]) => String(u).split("/").pop()) }; };

beforeAll(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  seller = await upsertSeller(db, DEMO_SELLER);
  await setOwnerPin(db, seller, "2468");
  buyer = (await db.query<{ id: number }>("insert into buyers (seller_id, buyer_code, name) values ($1, 'B1', 'Private Mills') returning id::int", [seller])).rows[0]!.id;
  app = createApp({ db, gateway, alerts: push, now: () => clock, authSecret: secret, tokenTtl: "12h" });
});
beforeEach(async () => { clock = noon; status = 201; await db.exec("delete from invoices; delete from sign_ins"); });

it("one empty alert for new matters, never repeated, and none for what was already there", async () => {
  await bill("OLD", "2026-12-20");
  const me = await signIn();
  expect((await on(me, "a")).status).toBe(200);
  expect((await call(me, "/me/alerts")).body).toEqual({ key: push.key, on: { from: 9, to: 19 } });
  expect((await run()).to).toEqual([]);

  const one = await bill("NEW-1", "2026-12-24");
  await bill("LATER", "2026-12-26"); // not today's matter
  expect((await run()).to).toEqual(["a"]);
  expect((await call(me, "/notices/latest")).body.items).toMatchObject([{ invoiceId: one }]);
  expect((await run()).to).toEqual([]);
  expect((await Promise.all([bill("NEW-2", "2026-12-24"), bill("NEW-3", "2026-12-24")])).length).toBe(2);
  expect((await run()).to).toEqual(["a"]); // two bills, one alert

  const [url, init] = [phone("a"), carrier.mock.calls.at(-1)?.[1] ?? {}] as [string, RequestInit];
  expect(init.body).toBeUndefined();
  const [, token, key] = /^vapid t=(.+), k=(.+)$/.exec(new Headers(init.headers).get("authorization")!)!;
  const raw = Buffer.from(key!, "base64url"), part = (from: number) => raw.subarray(from, from + 32).toString("base64url");
  const { payload } = await jwtVerify(token!, createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: part(1), y: part(33) } }), { audience: new URL(url).origin });
  expect(payload.sub).toBe("https://app.test");
  // Paid since: opening the alert shows the list, not a bill that needs nobody.
  await db.exec("update invoices set status = 'paid', amount_paid = amount, paid_on = '2026-12-24'");
  expect((await call(me, "/notices/latest")).body.items).toEqual([]);
});

it("keeps to the person's hours, and tries again only when nothing was sent", async () => {
  const me = await signIn();
  await on(me, "a", { from: 10, to: 18 });
  await bill("N1", "2026-12-24");
  expect((await run(new Date("2026-12-24T09:59:00+05:30"))).to).toEqual([]);
  expect((await run(new Date("2026-12-24T18:00:00+05:30"))).to).toEqual([]);
  status = 503;
  expect(await run()).toEqual({ failed: 1, to: ["a"] });
  status = 201;
  expect(await run()).toEqual({ failed: 0, to: ["a"] });
  status = 410; // the browser was reset
  await bill("N2", "2026-12-24");
  await run();
  expect((await call(me, "/me/alerts")).body.on).toBeNull();
  expect((await on(me, "a", { from: 18, to: 9 })).status).toBe(400);
});

it("stops with the sign-in, the PIN and the membership, but not when a day's sign-in runs out", async () => {
  const boss = { actor: "owner:TAPI", memberId: 0, version: 0, signIn: "" };
  const own = await signIn();
  const s = (await db.query<{ id: string; version: number }>("select id::text, version from sign_ins")).rows[0]!;
  Object.assign(boss, { version: s.version, signIn: s.id });
  member = await addMember(db, seller, { name: "Asha", phone: "+919876500001", role: "COLLECTIONS", pin: "482913" }, boss, clock);
  await db.query("update members set must_change_pin = false where id = $1", [member]);
  const asha = await signIn({ phone: "9876500001", pin: "482913" });
  await on(own, "own"); await on(asha, "asha");

  await bill("N1", "2026-12-24");
  clock = new Date(+noon + 24 * HOUR); // both sign-ins ran out in the night
  expect((await run()).to).toEqual(["own", "asha"]);
  expect((await run(new Date(+noon + 40 * 24 * HOUR))).to).toEqual([]);

  // A new sign-in on the same browser goes on for the same person and ends for someone else.
  const again = await signIn();
  expect((await call(again, "/me/alerts/keep", { endpoint: phone("own") })).body.on).toBe(true);
  expect((await call(again, "/me/alerts")).body.on).toEqual({ from: 9, to: 19 });
  const guest = await signIn({ phone: "9876500001", pin: "482913" });
  expect((await call(guest, "/me/alerts/keep", { endpoint: phone("own") })).body.on).toBe(false);
  await on(again, "own");

  await bill("N2", "2026-12-24");
  const now = (await db.query<{ id: string }>("select id::text from sign_ins where member_id = 0 order by created_at desc limit 1")).rows[0]!;
  await removeMember(db, seller, member, { ...boss, signIn: now.id }, clock);
  expect((await run()).to).toEqual(["own"]); // Asha is gone
  await bill("N3", "2026-12-24");
  await call(again, "/me/signout", {});
  expect((await run()).to).toEqual([]);
});

it("signing out other devices ends alerts there, also where the sign-in had run out", async () => {
  await on(await signIn(), "lost");
  clock = new Date(+noon + 13 * HOUR);
  const here = await signIn();
  await on(here, "here", { from: 0, to: 24 });
  await call(here, "/me/devices/end-others", {});
  await bill("N1", "2026-12-24");
  expect((await run()).to).toEqual(["here"]);
  await call(here, "/me/alerts/stop", {});
  await bill("N2", "2026-12-24");
  expect((await run()).to).toEqual([]);
});

it("contacts only the companies that carry browser alerts", async () => {
  const me = await signIn();
  for (const bad of ["http://fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.test/x", "https://localhost/x", "https://169.254.169.254/x", "https://fcm.googleapis.com:8443/x", "https://a@fcm.googleapis.com/x"]) {
    expect((await call(me, "/me/alerts", { endpoint: bad, from: 9, to: 19 })).status).toBe(400);
  }
  for (const good of ["https://web.push.apple.com/x", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-par02p.notify.windows.com/w/?token=x"]) expect(push.allows(good)).toBe(true);
});
