import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeEach, expect, it } from "vitest";
import {
  fromPglite, ingestInvoiceCsv, migrate, mockGateway, setBuyerContactPreference, setEmailReminders, setOwnerPin, upsertSeller, verifyAuditLog, type Db, type EmailSender, type OutgoingEmail,
} from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src";

const AT = new Date("2026-12-24T11:00:00+05:30");
const opened: Db[] = [];
let db: Db;
let app: ReturnType<typeof createApp>;
let clock: Date;
let mail: OutgoingEmail[];
let allow: boolean;
let owner: string;
const sender: EmailSender = { name: "resend", dailyLimit: 50, allows: () => allow, send: async (e) => { mail.push(e); return { status: "accepted", ref: "r" }; } };
const TOKEN = { B1: "mehta-link-token", B2: "patel-link-token", X1: "other-business-1" };
const later = (minutes: number) => { clock = new Date(AT.getTime() + minutes * 60_000); };

const get = async (path: string, cookie = "") => { const r = await app.request(path, { headers: { cookie } }); return { status: r.status, html: await r.text(), headers: r.headers }; };
const post = async (path: string, form: Record<string, string> = {}, cookie = "") => {
  const r = await app.request(path, { method: "POST", body: new URLSearchParams(form), headers: { cookie } });
  return { status: r.status, html: await r.text(), cookie: r.headers.get("set-cookie") ?? "", to: r.headers.get("location") };
};
const api = async (path: string, body?: object, token = owner) => {
  const r = await app.request(`/api/owner${path}`, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: (await r.json()) as any };
};
const open = async (token: string, code: string) => post(`/b/${token}/history/open`, { code });
const history = (token: string, cookie = "") => get(`/b/${token}/history`, cookie);
const SHOWN = "Your account</h1>";

beforeEach(async () => {
  clock = AT;
  mail = [];
  allow = true;
  db = fromPglite(new PGlite());
  opened.push(db);
  await migrate(db);
  app = createApp({ db, authSecret: new TextEncoder().encode("x".repeat(32)), gateway: mockGateway({ publicBaseUrl: "http://test" }), now: () => clock, email: sender, publicBaseUrl: "https://pay.test" });
  const head = "invoice_number,buyer_code,buyer_name,buyer_phone,buyer_email,buyer_language,buyer_city,invoice_date,due_date,amount,amount_paid,paid_on";
  for (const [code, rows] of [
    ["TAPI", ["OLD1,B1,Mehta,+919876543210,mehta@buyer.in,en,Surat,2026-09-01,2026-10-01,700,700,2026-10-05", "A1,B1,Mehta,+919876543210,mehta@buyer.in,en,Surat,2026-11-20,2026-12-20,1000,0,", "A2,B1,Mehta,+919876543210,mehta@buyer.in,en,Surat,2026-12-01,2026-12-30,500,0,", "P9,B2,Patel,+919876543211,,en,Surat,2026-11-20,2026-12-21,900,0,"]],
    ["OTHER", ["Z1,X1,Zed,+919876543212,,en,Surat,2026-11-20,2026-12-21,900,0,"]],
  ] as const) {
    const id = await upsertSeller(db, { ...DEMO_SELLER, code, udyamNumber: null });
    await setOwnerPin(db, id, "2468", "First Owner");
    await ingestInvoiceCsv(db, id, "x.csv", [head, ...rows].join("\n"), "2026-12-24");
    if (code === "TAPI") await setEmailReminders(db, id, true, "asha@textiles.in", "owner:TAPI", AT);
  }
  for (const [code, token] of Object.entries(TOKEN)) await db.query("update buyers set pay_token = $2 where buyer_code = $1", [code, token]);
  owner = (await api("/login", { code: "TAPI", pin: "2468" })).body.token;
}, 60_000);
afterAll(async () => { for (const d of opened) await d.close(); });

it("never shows past bills to someone who only has the link", async () => {
  const page = await get(`/b/${TOKEN.B1}`);
  expect(page.html).not.toContain("OLD1");
  expect(page.headers.get("referrer-policy")).toBe("no-referrer");
  const gate = await history(TOKEN.B1);
  expect(gate.html).toContain("needs a code");
  expect(gate.html).not.toMatch(/OLD1|mehta@|A1/);
  expect((await history("nosuchtoken1")).status).toBe(404);
});

it("opens once with the business's code, on that device, for a day", async () => {
  const { body } = await api("/buyers/B1/access", {});
  expect(body.link).toBe(`https://pay.test/b/${TOKEN.B1}/history`);
  const ok = await open(TOKEN.B1, ` ${body.code.toLowerCase().replace("-", " ")}`);
  expect(ok.status).toBe(303);
  expect(ok.cookie).toMatch(/HttpOnly/);
  expect(ok.cookie).toMatch(/Secure/);
  expect(ok.cookie).toContain(`Path=/b/${TOKEN.B1}`);
  const cookie = ok.cookie.split(";")[0]!;
  expect((await api("/buyers/B1/details", { registeredAddress: "Internal Road" })).status).toBe(200);
  const h = await history(TOKEN.B1, cookie);
  expect(h.html).not.toMatch(/Internal Road|name="pan"/);
  expect(h.html).toContain(SHOWN);
  expect(h.html).toContain("OLD1");
  expect(h.html).not.toContain("P9");
  expect((await open(TOKEN.B1, body.code)).status).toBe(400); // forwarded with its code: already used
  expect((await history(TOKEN.B1)).html).not.toContain(SHOWN);
  for (const other of [TOKEN.B2, TOKEN.X1]) expect((await history(other, cookie)).html).not.toMatch(/OLD1|Bills and payments<\/h1>/);
  later(24 * 60 + 1);
  expect((await history(TOKEN.B1, cookie)).html).not.toContain(SHOWN);
  expect(JSON.stringify((await db.query("select * from buyer_access")).rows)).not.toContain(body.code);
  expect((await verifyAuditLog(db)).ok).toBe(true);
});

it("refuses a code for another buyer or business, an expired one, and guessing", async () => {
  const code = async () => (await api("/buyers/B1/access", {})).body.code as string;
  const first = await code();
  expect((await open(TOKEN.B2, first)).status).toBe(400);
  expect((await open(TOKEN.X1, first)).status).toBe(400);
  const second = await code(); // replaces the first
  expect((await open(TOKEN.B1, first)).status).toBe(400);
  later(3 * 24 * 60 + 1);
  expect((await open(TOKEN.B1, second)).status).toBe(400);
  const third = await code();
  for (let i = 0; i < 5; i++) await open(TOKEN.B1, "AAAAA-AAAAA");
  expect((await open(TOKEN.B1, third)).status).toBe(400);
  const race = await code();
  expect((await Promise.all([open(TOKEN.B1, race), open(TOKEN.B1, race)])).map((r) => r.status).sort()).toEqual([303, 400]);
});

it("ends when the business, the buyer or a changed contact ends it", async () => {
  const enter = async () => (await open(TOKEN.B1, (await api("/buyers/B1/access", {})).body.code)).cookie.split(";")[0]!;
  const seen = async (cookie: string) => (await history(TOKEN.B1, `${cookie}; rmk_buyer_lang=en`)).html.includes(SHOWN);
  const [a, b, c] = [await enter(), await enter(), await enter()];
  const list = (await api("/buyers/B1/access")).body.access;
  expect(list).toHaveLength(3);
  const other = (await api("/login", { code: "OTHER", pin: "2468" })).body.token;
  expect((await api(`/buyers/B1/access/${list[2].id}/end`, {}, other)).status).toBe(404);
  expect((await api(`/buyers/B1/access/${list[2].id}/end`, {})).status).toBe(200);
  expect([await seen(a), await seen(b), await seen(c)]).toEqual([false, true, true]);
  await post(`/b/${TOKEN.B1}/history/close`, {}, b);
  expect([await seen(b), await seen(c)]).toEqual([false, true]);
  const seller = (await db.query<{ id: number }>("select id::int from sellers where code = 'TAPI'")).rows[0]!.id;
  await setBuyerContactPreference(db, seller, "B1", { language: "hi" }, "owner:TAPI");
  expect(await seen(c)).toBe(true);
  await setBuyerContactPreference(db, seller, "B1", { phone: "+919800000001" }, "owner:TAPI");
  expect(await seen(c)).toBe(false);
});

it("ends a person's codes, and history opened with them, when that person's access changes", async () => {
  const staff = async (phone: string) => {
    await api("/team", { name: "Ravi", phone, role: "COLLECTIONS", pin: "482913" });
    const first = (await api("/login", { code: "TAPI", phone, pin: "482913" })).body.token;
    const token = (await api("/me/pin", { current: "482913", next: "739104" }, first)).body.token;
    return { token, id: (await api("/team")).body.team.find((m: any) => m.phone.endsWith(phone)).id as number };
  };
  const make = async (buyer: string, by: string) => (await api(`/buyers/${buyer}/access`, {}, by)).body.code as string;
  const works = async (link: string, code: string) => (await open(link, code)).status === 303;

  const ravi = await staff("9876500001");
  const used = (await open(TOKEN.B1, await make("B1", ravi.token))).cookie.split(";")[0]!;
  expect((await history(TOKEN.B1, used)).html).toContain(SHOWN);
  const unused = await make("B1", ravi.token);
  const mine = await make("B2", owner);
  expect((await api(`/team/${ravi.id}/remove`, {})).status).toBe(200);
  expect((await history(TOKEN.B1, used)).html).not.toContain(SHOWN);
  expect(await works(TOKEN.B1, unused)).toBe(false);
  expect(await works(TOKEN.B2, mine)).toBe(true);

  const asha = await staff("9876500002");
  const hers = await make("B1", asha.token);
  await api(`/team/${asha.id}`, { role: "VIEWER" });
  expect(await works(TOKEN.B1, hers)).toBe(false);

  const before = await make("B2", owner);
  owner = (await api("/me/pin", { current: "2468", next: "605182" })).body.token;
  expect(await works(TOKEN.B2, before)).toBe(false);

  const recoveryCode = (await api("/recovery-code", { pin: "605182" })).body.recoveryCode;
  const last = await make("B2", owner);
  const link = (await api("/recover", { code: "TAPI", recoveryCode })).body.reset;
  expect((await api("/recover/pin", { reset: link, pin: "918273" })).status).toBe(200);
  expect(await works(TOKEN.B2, last)).toBe(false);
});

it("emails a code only to the address on file, a few times a day, for ten minutes", async () => {
  expect((await history(TOKEN.B1)).html).toContain("Email me a code");
  expect((await history(TOKEN.B2)).html).not.toContain("Email me a code"); // no address
  await post(`/b/${TOKEN.B1}/history/email`, { email: "thief@evil.in" });
  expect(mail.map((m) => m.to)).toEqual(["mehta@buyer.in"]);
  const code = (n: number) => mail[n]!.text.match(/[A-Z2-9]{5}-[A-Z2-9]{5}/)![0];
  later(11);
  expect((await open(TOKEN.B1, code(0))).status).toBe(400);
  await post(`/b/${TOKEN.B1}/history/email`);
  expect((await open(TOKEN.B1, code(1))).status).toBe(303);
  await Promise.all([1, 2, 3].map(() => post(`/b/${TOKEN.B1}/history/email`)));
  expect(mail).toHaveLength(3);
  allow = false;
  expect((await post(`/b/${TOKEN.B1}/history/email`)).status).toBe(400);
});

it("shows every kind of payment, and keeps notes, scores and undone payments private", async () => {
  await post(`/b/${TOKEN.B1}/pay`, { invoice: String((await db.query<{ id: number }>("select id::int from invoices where invoice_number = 'A1'")).rows[0]!.id) });
  const waiting = await get(`/b/${TOKEN.B1}`);
  expect(waiting.html).toContain("Payment not confirmed yet");
  expect(waiting.html).not.toContain("Receipts from the last 30 days");
  const link = waiting.html.match(/href="http:\/\/test(\/pay\/mock\/[^"]+)"/)![1]!;
  await post(`${link}/pay`);
  await post(`${link}/pay`); // refreshed
  const after = (await get(`/b/${TOKEN.B1}`)).html;
  expect(after).not.toContain("Payment not confirmed yet");
  expect(after).toContain("Receipts from the last 30 days");
  expect((await db.query("select 1 from invoice_gateway_payments")).rows).toHaveLength(1);

  const seller = (await db.query<{ s: number; b: number; i: number }>("select i.seller_id::int as s, i.buyer_id::int as b, i.id::int as i from invoices i where invoice_number = 'A2'")).rows[0]!;
  const add = async (key: string, undone: boolean) => (await db.query<{ id: number }>(
    `insert into offline_payments (seller_id, buyer_id, method, amount_paise, allocations, paid_on, reference, details, once_key, recorded_by, recorded_at, undone_by, undone_at, undo_reason)
     values ($1, $2, 'bank', 20000, '[]', '2026-12-17', $3, 'STAFF NOTE slow payer', $3, 'Asha Accountant', $4, $5, $6, $5) returning id::int`,
    [seller.s, seller.b, key, AT, undone ? "someone" : null, undone ? AT : null])).rows[0]!.id;
  const kept = await add("UTR777", false);
  const undone = await add("UTR888", true);
  await db.query("insert into invoice_payments (invoice_id, source, external_ref, amount, paid_on, offline_payment_id) values ($1, 'bank', 'x', 200, '2026-12-17', $2)", [seller.i, kept]);
  await db.query("update invoices set status = 'written_off', paid_on = null where invoice_number = 'OLD1'");
  const cookie = (await open(TOKEN.B1, (await api("/buyers/B1/access", {})).body.code)).cookie.split(";")[0]!;
  const h = (await history(TOKEN.B1, cookie)).html;
  expect(h).toContain("Paid online");
  expect(h).toContain("17 Dec 2026</b> · Bank transfer");
  const record = await get(`/b/${TOKEN.B1}/history/payment/${kept}`, cookie);
  expect(record.html).toContain("UTR777");
  expect(record.html).toContain("No payment company confirmed it");
  expect((await get(`/b/${TOKEN.B1}/history/payment/${undone}`, cookie)).status).toBe(404);
  expect((await get(`/b/${TOKEN.B1}/history/payment/${kept}`)).html).not.toContain("UTR777");
  expect(h + record.html).not.toMatch(/STAFF NOTE|Asha Accountant|UTR888|risk|score|written/i);
});

it("puts a disputed bill on hold and leaves the others payable", async () => {
  const id = (await db.query<{ id: number }>("select id::int from invoices where invoice_number = 'A1'")).rows[0]!.id;
  await post(`/b/${TOKEN.B1}/dispute`, { invoice: String(id), reason: "Wrong amount", details: "Two rolls short" });
  const status = (await db.query<{ s: string }>("select status::text as s from invoices where id = $1", [id])).rows[0]!.s;
  if (status !== "disputed") await db.query("update invoices set status = 'disputed' where id = $1", [id]);
  const { html } = await get(`/b/${TOKEN.B1}`);
  expect(html).toContain("On hold");
  expect(html).toContain("Pay all ₹500.00");
});
