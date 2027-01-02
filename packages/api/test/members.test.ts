import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { fromPglite, ingestInvoiceCsv, migrate, mockGateway, saveCashBalance, setOwnerPin, upsertSeller, verifyAuditLog, type Db } from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src";

// M49: one person per role in one business, and a second business to check isolation.
const NOW = new Date("2026-12-24T11:00:00+05:30");
let db: Db;
let app: ReturnType<typeof createApp>;
let seller: number;
const tokens: Record<string, string> = {};
const ids: Record<string, number> = {};
const PHONE = { ACCOUNTANT: "9876500001", COLLECTIONS: "9876500002", VIEWER: "9876500003", SECOND: "9876500004" };
const call = async (who: string, method: string, path: string, body?: unknown) => {
  const r = await app.request(`/api/owner${path}`, { method, headers: { "content-type": "application/json", authorization: `Bearer ${tokens[who] ?? ""}` }, ...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}) });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as any };
};
const login = async (code: string, pin: string, phone?: string) => call("", "POST", "/login", { code, pin, ...(phone ? { phone } : {}) });
const join = async (who: string, role: string, phone: string) => {
  ids[who] = (await call("OWNER", "POST", "/team", { name: `${who[0]}${who.slice(1).toLowerCase()} Person`, phone, role, pin: "482913" })).body.id;
  tokens[who] = (await login("TAPI", "482913", phone)).body.token;
  tokens[who] = (await call(who, "POST", "/me/pin", { current: "482913", next: "739104" })).body.token;
};

beforeAll(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  app = createApp({ db, authSecret: new TextEncoder().encode("x".repeat(32)), gateway: mockGateway({ publicBaseUrl: "http://test" }), now: () => NOW });
  for (const code of ["TAPI", "OTHER"]) {
    const id = await upsertSeller(db, { ...DEMO_SELLER, code, udyamNumber: null });
    await setOwnerPin(db, id, "2468", "First Owner");
    if (code === "TAPI") seller = id;
    await ingestInvoiceCsv(db, id, "x.csv", "invoice_number,buyer_code,buyer_name,buyer_phone,buyer_language,buyer_city,invoice_date,due_date,amount,amount_paid,paid_on\nA1,B1,Mehta Fabrics,+919876543210,en,Surat,2026-11-20,2026-12-10,1000,0,\nA2,B1,Mehta Fabrics,+919876543210,en,Surat,2026-11-20,2026-12-12,500,0,\n", "2026-12-24");
  }
  await saveCashBalance(db, seller, 777_111, "2026-12-24", "test", NOW);
  tokens.OWNER = (await login("TAPI", "2468")).body.token;
  tokens.OTHER = (await login("OTHER", "2468")).body.token;
  for (const role of ["ACCOUNTANT", "COLLECTIONS", "VIEWER"] as const) await join(role, role, PHONE[role]);
});
afterAll(() => db.close());

// Written from the plan, not from the code: o owner, a accountant, c collections, v viewer.
const PLAN: Record<string, string> = {
  "GET /me": "oacv", "POST /me/pin": "oacv", "GET /me/devices": "oacv", "POST /me/devices/:id/end": "oacv", "POST /me/devices/end-others": "oacv", "POST /me/signout": "oacv", "POST /me/tour": "oacv", "POST /notices/read": "oacv",
  "GET /overview": "oacv", "GET /menu": "oacv", "GET /receivables": "oacv", "GET /search": "oacv", "GET /buyers": "oacv", "GET /buyers/:code": "oacv", "GET /bills/:id": "oacv",
  "GET /tasks": "oacv", "GET /payments": "oacv", "GET /payment-proofs": "oacv", "GET /payment-proofs/:id/file": "oacv", "POST /payment-proofs/:id/verify": "oa", "POST /payment-proofs/:id/refuse": "oa", "GET /deliveries": "oacv", "POST /deliveries/:id/retry": "oc", "GET /cash-cycle": "oacv", "GET /prediction": "oacv", "GET /notices": "oacv",
  "GET /calendar": "oacv", "GET /disputes": "oacv", "GET /proof/:id": "oacv", "GET /installments": "oacv", "GET /recovery": "oacv", "GET /recovery/:id/pdf": "oacv",
  "GET /buyers/:code/statement": "oacv", "GET /buyers/:code/statement/pdf": "oacv",
  "GET /statements": "oav", "GET /statements/csv": "oav", "GET /buyers/:code/statement/csv": "oav",
  "GET /voice": "oacv", "GET /whatsapp": "oacv", "POST /ask": "oacv", "GET /ask/chats": "oacv", "GET /ask/chats/:id": "oacv", "POST /ask/chats/:id/delete": "oacv", "POST /ask/voice": "oacv",
  "POST /bills": "oa", "POST /bills/:id/correct": "oa", "POST /bills/:id/payments": "oa", "POST /payments/:id/undo": "oa", "POST /payments/statement/preview": "oa", "POST /payments/statement": "oa", "POST /invoices/scan": "oa", "POST /invoices/scan/review": "oa", "POST /invoices/preview": "oa", "POST /invoices/import": "oa",
  "POST /buyers": "oac", "POST /buyers/:code/contact": "oac", "POST /buyers/:code/details": "oac", "POST /buyer-changes/:id": "o",
  "GET /buyers/:code/access": "oc", "POST /buyers/:code/access": "oc", "POST /buyers/:code/access/:id/end": "oc",
  "POST /reminders/run": "oc", "POST /tasks/:id/contact": "oc", "POST /tasks/:id/done": "oc", "POST /voice": "oc", "POST /whatsapp": "oc",
  "POST /proof": "oac", "POST /disputes/:id/review": "oac", "POST /installments/:id": "o", "GET /installments/:id/cash": "o", "GET /installments/bills": "o", "POST /installments": "o", "POST /installments/:id/cancel": "o",
  "GET /cash": "oav", "GET /briefing": "oav", "POST /cash/balance": "oa", "POST /cash/outgoings": "oa", "POST /cash/outgoings/:id/paid": "oa", "POST /cash/outgoings/:id/remove": "oa",
  "POST /briefing/generate": "oa", "POST /briefing/schedule": "o",
  "GET /credit": "oav", "GET /credit/:code/order": "oav", "POST /credit/:code": "o", "POST /buyers/:code/check-pan": "o", "GET /buyers/:code/identity": "o", "POST /buyers/:code/identity": "o", "GET /buyers/:code/passport": "o", "POST /reviews/:id": "o",
  "GET /settings": "oav", "GET /integrations": "oav", "GET /setup": "oav", "POST /settings": "o", "POST /setup": "o", "POST /setup/preview": "o", "POST /email": "o",
  "GET /history": "o", "GET /history/csv": "o", "GET /team": "o", "POST /team": "o", "POST /team/:id": "o", "POST /team/:id/pin": "o", "POST /team/:id/remove": "o", "POST /team/invites": "o", "POST /team/invites/:id/cancel": "o", "POST /recovery-code": "o",
  "GET /me/alerts": "oacv", "POST /me/alerts": "oacv", "POST /me/alerts/keep": "oacv", "POST /me/alerts/stop": "oacv", "GET /notices/latest": "oacv",
  "GET /usage": "oav", "POST /usage/limits": "o", "POST /usage/plan": "o", "POST /usage/practice": "o",
  "GET /books": "oa", "POST /books/read": "oa", "POST /books/approve": "oa", "POST /books/settle": "oa", "POST /books/tally": "o", "POST /books/zoho": "o", "POST /books/zoho/finish": "o",
  "POST /books/zoho/choose": "o", "POST /books/practice": "o", "POST /books/pause": "o", "POST /books/disconnect": "o",
  "GET /data": "o", "POST /data/export": "o", "POST /data/deletion": "o", "POST /data/deletion/cancel": "o",
};
const OPEN = ["POST /login", "GET /register", "POST /register", "POST /recover", "POST /recover/pin", "POST /join"];

it("states who may use every route there is", () => {
  const real = [...new Set(app.routes.filter((r) => r.path.startsWith("/api/owner/") && r.method !== "ALL").map((r) => `${r.method} ${r.path.slice("/api/owner".length)}`))].sort();
  expect(real).toEqual([...Object.keys(PLAN), ...OPEN].sort());
});

it("refuses each role everything the plan does not give it, on every route", async () => {
  const wrong: string[] = [];
  for (const [route, roles] of Object.entries(PLAN)) {
    const [method, path] = route.split(" ") as [string, string];
    const real = path.replace(":code", "B1").replace(":id", "999999");
    for (const [letter, who] of [["o", "OWNER"], ["a", "ACCOUNTANT"], ["c", "COLLECTIONS"], ["v", "VIEWER"]] as const) {
      const r = await call(who, method, real);
      // This one really signs them out, so they come back for the next route.
      if (path === "/me/signout") tokens[who] = (who === "OWNER" ? await login("TAPI", "2468") : await login("TAPI", "739104", PHONE[who])).body.token;
      const refused = r.status === 403 && r.body.error === "role";
      if (refused === roles.includes(letter) || r.status === 401 || r.status >= 500) wrong.push(`${who} ${route} -> ${r.status}`);
    }
    if ((await call("", method, real)).status !== 401) wrong.push(`nobody ${route}`);
  }
  expect(wrong).toEqual([]);
}, 120_000);

it("keeps quick add for staff and reserves private details for owners", async () => {
  for (const role of ["OWNER", "ACCOUNTANT", "COLLECTIONS"]) {
    expect((await call(role, "POST", "/buyers", { name: "Quick " + role })).status).toBe(201);
  }
  for (const role of ["ACCOUNTANT", "COLLECTIONS", "VIEWER"]) {
    expect((await call(role, "POST", "/buyers/B1/details", { registeredAddress: "" })).status).toBe(403);
    expect((await call(role, "GET", "/buyers/B1")).body.business).toBeUndefined();
    if (role !== "ACCOUNTANT") expect((await call(role, "GET", "/buyers")).body.buyers[0].preferredDays).toBeNull();
  }
});

it("refuses a route nobody has listed, and odd spellings of a listed one", async () => {
  for (const path of ["/new-thing", "/settings/", "/SETTINGS", "/cash/../settings", "//settings", "/settings%2F"]) expect([path, [403, 404].includes((await call("VIEWER", "POST", path)).status)]).toEqual([path, true]);
  expect((await call("COLLECTIONS", "GET", "/cash?x=/me")).status).toBe(403);
  expect((await app.request("/api/owner/cash", { method: "HEAD", headers: { authorization: `Bearer ${tokens.COLLECTIONS}` } })).status).toBe(403);
});

it("keeps cash and credit from collections staff wherever they look", async () => {
  const seen = await Promise.all(["/overview", "/search?q=mehta", "/buyers", "/buyers/B1", "/notices", "/calendar", "/tasks", "/cash-cycle"].map((p) => call("COLLECTIONS", "GET", p)));
  const text = JSON.stringify(seen.map((s) => s.body));
  expect(seen.every((s) => s.status === 200)).toBe(true);
  expect(text).not.toContain("777111");
  expect(seen[3]!.body.credit).toBeNull();
  expect((await call("ACCOUNTANT", "GET", "/buyers/B1")).body.credit).not.toBeNull();
  const ask = async (who: string, question: string) => (await call(who, "POST", "/ask", { question })).body;
  for (const question of ["Will I run short of cash?", "Which buyers have credit warnings?"]) {
    expect(await ask("COLLECTIONS", question)).toMatchObject({ status: "missing", headline: "Your role does not include this.", records: [] });
    expect((await ask("VIEWER", question)).headline).not.toContain("role");
  }
  expect(JSON.stringify(await ask("COLLECTIONS", "Buyer B1"))).not.toMatch(/score|history|\/credit/i);
  expect((await ask("COLLECTIONS", "How much is overdue?")).amount).toBe(1500);
});

it("lets staff reply on a dispute but only an owner resolve it", async () => {
  const id = (await db.query<{ id: number }>("insert into invoice_disputes (invoice_id, buyer_id, reason, details, opened_at) select id, buyer_id, 'Other', 'short', now() from invoices where seller_id = $1 and invoice_number = 'A2' returning id::int", [seller])).rows[0]!.id;
  await db.query("update invoices set status = 'disputed' where seller_id = $1 and invoice_number = 'A2'", [seller]);
  expect((await call("ACCOUNTANT", "POST", `/disputes/${id}/review`, { resolve: true, response: "All fine" })).status).toBe(403);
  expect((await call("ACCOUNTANT", "POST", `/disputes/${id}/review`, { resolve: false, response: "Checking the challan" })).status).toBe(200);
  expect((await call("OWNER", "POST", `/disputes/${id}/review`, { resolve: true, response: "Agreed" })).status).toBe(200);
  const actors = (await db.query<{ actor: string }>("select actor from audit_log where entity_type = 'invoice_dispute' order by seq")).rows.map((r) => r.actor);
  expect(actors).toEqual([`member:${ids.ACCOUNTANT} Accountant Person`, "owner:TAPI"]);
});

it("records the person behind every kind of change, and the log still checks out", async () => {
  await call("COLLECTIONS", "POST", "/buyers/B1/contact", { whatsappOptIn: true });
  await call("ACCOUNTANT", "POST", "/cash/balance", { balance: "1,000" });
  const last = (await db.query<{ actor: string }>("select actor from audit_log order by seq desc limit 2")).rows.map((r) => r.actor);
  expect(last).toEqual([`member:${ids.ACCOUNTANT} Accountant Person`, `member:${ids.COLLECTIONS} Collections Person`]);
  const all = (await db.query<{ actor: string }>("select distinct actor from audit_log")).rows.map((r) => r.actor);
  expect(all.filter((a) => /^owner:\d/.test(a))).toEqual([]); // no more "owner:1", which named only the business
  expect((await verifyAuditLog(db)).ok).toBe(true);
  expect(JSON.stringify((await db.query("select payload from audit_log")).rows)).not.toMatch(/98765000|482913|739104/);
});

it("makes a new person choose their own PIN before anything else", async () => {
  const { id } = (await call("OWNER", "POST", "/team", { name: "New Person", phone: "+91 98765 00009", role: "OWNER", pin: "482913" })).body;
  tokens.NEW = (await login("tapi", "482913", "09876500009")).body.token;
  expect((await call("NEW", "GET", "/me")).body).toMatchObject({ role: "OWNER", memberName: "New Person", mustChangePin: true });
  expect((await call("NEW", "GET", "/overview")).body.error).toBe("change_pin");
  expect((await call("NEW", "POST", "/team", {})).body.error).toBe("change_pin");
  expect((await call("NEW", "POST", "/me/pin", { current: "000000", next: "605182" })).status).toBe(400);
  expect((await call("NEW", "POST", "/me/pin", { current: "482913", next: "482913" })).status).toBe(409);
  expect((await call("NEW", "POST", "/me/pin", { current: "482913", next: "111111" })).status).toBe(409);
  const before = tokens.NEW!;
  tokens.NEW = (await call("NEW", "POST", "/me/pin", { current: "482913", next: "605182" })).body.token;
  expect((await call("NEW", "GET", "/overview")).status).toBe(200);
  tokens.STALE = before;
  expect((await call("STALE", "GET", "/me")).status).toBe(401);
  expect((await call("OWNER", "POST", `/team/${id}/remove`)).status).toBe(200);
});

it("applies a new role, a PIN reset and a removal at once, to that person only", async () => {
  await join("SECOND", "COLLECTIONS", PHONE.SECOND);
  expect((await call("OWNER", "POST", `/team/${ids.SECOND}`, { role: "VIEWER" })).status).toBe(200);
  expect((await call("SECOND", "GET", "/me")).status).toBe(401); // signed out, then back in with the new role
  tokens.SECOND = (await login("TAPI", "739104", PHONE.SECOND)).body.token;
  expect((await call("SECOND", "POST", "/reminders/run")).status).toBe(403);
  expect((await call("OWNER", "POST", `/team/${ids.SECOND}/pin`, { pin: "918273" })).status).toBe(200);
  expect((await login("TAPI", "739104", PHONE.SECOND)).status).toBe(401);
  expect((await login("TAPI", "918273", PHONE.SECOND)).body.owner.mustChangePin).toBe(true);
  tokens.SECOND = (await login("TAPI", "918273", PHONE.SECOND)).body.token;
  expect((await call("OWNER", "POST", `/team/${ids.SECOND}/remove`)).status).toBe(200);
  expect((await call("SECOND", "GET", "/me")).status).toBe(401);
  expect((await login("TAPI", "918273", PHONE.SECOND)).status).toBe(401);
  for (const who of ["OWNER", "ACCOUNTANT", "COLLECTIONS", "VIEWER"]) expect((await call(who, "GET", "/me")).status).toBe(200);
  // The number is free again for someone new, and the old record stays for the audit log.
  await join("SECOND", "VIEWER", PHONE.SECOND);
  expect((await call("SECOND", "GET", "/overview")).status).toBe(200);
});

it("always leaves the business an owner", async () => {
  await call("OWNER", "POST", `/team/${ids.SECOND}`, { role: "OWNER" });
  tokens.SECOND = (await login("TAPI", "739104", PHONE.SECOND)).body.token;
  expect((await call("SECOND", "POST", `/team/${ids.SECOND}`, { role: "VIEWER" })).status).toBe(409);
  expect((await call("SECOND", "POST", `/team/${ids.SECOND}/remove`)).status).toBe(409);
  expect((await call("SECOND", "POST", "/team/0/remove")).status).toBe(400); // the owner who registered is not in the list
  expect((await call("SECOND", "POST", "/recovery-code", { pin: "739104" })).status).toBe(409);
  expect((await call("OWNER", "GET", "/me")).body).toMatchObject({ role: "OWNER", memberId: 0 });
});

it("keeps one business's team out of another's reach", async () => {
  expect((await call("OTHER", "GET", "/team")).body.team).toEqual([]);
  for (const [path, body] of [["", { role: "VIEWER" }], ["/pin", { pin: "918273" }], ["/remove", {}]] as const) expect((await call("OTHER", "POST", `/team/${ids.VIEWER}${path}`, body)).status).toBe(404);
  expect((await login("OTHER", "739104", PHONE.VIEWER)).status).toBe(401);
  // The same person may work for both, with separate PINs.
  expect((await call("OTHER", "POST", "/team", { name: "Shared CA", phone: PHONE.VIEWER, role: "VIEWER", pin: "482913" })).status).toBe(200);
  expect((await login("OTHER", "482913", PHONE.VIEWER)).body.owner).toMatchObject({ code: "OTHER", role: "VIEWER" });
  expect((await call("OWNER", "POST", "/team", { name: "Again", phone: PHONE.VIEWER, role: "VIEWER", pin: "482913" })).status).toBe(409);
});

it("limits guesses for one person without locking out the others", async () => {
  for (let i = 0; i < 10; i++) expect((await login("TAPI", "000000", "9876599999")).status).toBe(401);
  expect((await login("TAPI", "000000", "9876599999")).status).toBe(429);
  expect((await login("TAPI", "2468")).status).toBe(200);
  expect((await login("TAPI", "739104", PHONE.VIEWER)).status).toBe(200);
  expect((await login("TAPI", "2468", PHONE.VIEWER)).status).toBe(401); // the owner's PIN is not everyone's
});

it("keeps read notifications per person", async () => {
  const key = (await call("OWNER", "GET", "/notices")).body.items[0].key;
  await call("VIEWER", "POST", "/notices/read", { keys: [key], read: true });
  const read = async (who: string) => (await call(who, "GET", "/notices")).body.items.find((i: any) => i.key === key).read;
  expect([await read("VIEWER"), await read("OWNER"), await read("COLLECTIONS")]).toEqual([true, false, false]);
});

it("gives buyer links only to people who send them", async () => {
  const token = "Abcdef_123456-xy";
  await db.query("update buyers set pay_token = $2, whatsapp_opt_in = true where seller_id = $1 and buyer_code = 'B1'", [seller, token]);
  await db.query(
    `insert into reminder_messages (seller_id, buyer_id, channel, language, tone, body, invoice_ids, provider, sent_at, sent_on, checks)
     select $1, id, 'SMS', 'en', 'FRIENDLY', 'Pay: http://test/b/${token} Stop: http://test/stop/${token}', '{}', 'mock', now(), '2026-12-24', '{}' from buyers where seller_id = $1 and buyer_code = 'B1'`, [seller]);
  const seen = async (who: string) => {
    const all = [];
    for (const path of ["/deliveries", "/tasks", "/whatsapp", "/buyers/B1", "/search?q=Mehta", "/recovery"]) all.push(JSON.stringify((await call(who, "GET", path)).body));
    return all.join().includes(token);
  };
  expect([await seen("OWNER"), await seen("COLLECTIONS"), await seen("ACCOUNTANT"), await seen("VIEWER")]).toEqual([true, true, false, false]);
  expect((await call("VIEWER", "GET", "/deliveries")).body.items[0].body).toBe("Pay: http://test/b/hidden Stop: http://test/stop/hidden");
});

it("remembers the tour per person, and offers a new one with a new role", async () => {
  await db.query("update members set tour_role = null");
  await db.query("update sellers set owner_tour_role = null");
  const done = async () => Promise.all(["OWNER", "ACCOUNTANT", "COLLECTIONS", "OTHER"].map(async (who) => (await call(who, "GET", "/me")).body.tourDone));
  expect(await done()).toEqual([false, false, false, false]);
  await call("ACCOUNTANT", "POST", "/me/tour");
  expect(await done()).toEqual([false, true, false, false]);
  await call("OWNER", "POST", "/me/tour");
  expect(await done()).toEqual([true, true, false, false]);
  await call("OWNER", "POST", `/team/${ids.ACCOUNTANT}`, { role: "VIEWER" });
  tokens.ACCOUNTANT = (await login("TAPI", "739104", PHONE.ACCOUNTANT)).body.token;
  expect(await done()).toEqual([true, false, false, false]);
});
