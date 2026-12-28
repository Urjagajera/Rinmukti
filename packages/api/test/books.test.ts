/** M61: Tally and Zoho Books, against made-up answers in the shape each one documents. No network. */
import { PGlite } from "@electric-sql/pglite";
import { beforeEach, expect, it, vi } from "vitest";
import { tallyBills } from "@rinmukti/core";
import {
  dueBookConnections, fromPglite, getBookConnection, ingestInvoiceCsv, memoryOutbox, migrate, mockGateway, pauseBooks, saveBooks, runScheduledReminders, setOwnerPin, upsertSeller, type Db,
} from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src/app";
import { readDueBooks, tallyHelper, zohoBooks, zohoConfig } from "../src/books";

const ENV = { ZOHO_CLIENT_ID: "id", ZOHO_CLIENT_SECRET: "client-secret", ZOHO_REDIRECT_URI: "https://app.test/settings/books/zoho" };
const HOUR = 3_600_000;
const gateway = mockGateway({ publicBaseUrl: "http://test" });
let db: Db, app: ReturnType<typeof createApp>, clock: Date, ids: Record<"TAPI" | "OTHER", number>, tokens: Record<"TAPI" | "OTHER", string>;
let zoho: ReturnType<typeof zohoBooks>;
/** What Zoho Books has now, and how it answers. */
let books: Array<Record<string, unknown>>, orgs: Array<Record<string, unknown>>, fail: { token?: object; page?: number; status?: number }, asked: Array<{ url: string; body: string; auth: string }>;

const bill = (n: number, more = {}) => ({
  invoice_id: `98200000056711${n}`, customer_id: `c${n}`, customer_name: `Buyer ${n}`, invoice_number: `INV-${n}`, status: "sent", date: "2026-12-01", due_date: "2026-12-20",
  total: 1000, balance: 1000, currency_code: "INR", last_payment_date: "", write_off_amount: 0, ...more });
const answer = (body: object, status = 200) => new Response(JSON.stringify(body), { status });
const fakeZoho = vi.fn(async (input: unknown, init?: RequestInit) => {
  const url = new URL(String(input));
  asked.push({ url: url.href, body: String(init?.body ?? ""), auth: new Headers(init?.headers).get("authorization") ?? "" });
  if (url.pathname === "/oauth/v2/token") return answer(fail.token ?? { access_token: "access-1", refresh_token: "refresh-1", expires_in: 3600 });
  if (url.pathname === "/oauth/v2/token/revoke") return answer({ status: "success" });
  if (url.pathname === "/books/v3/organizations") return answer({ code: 0, organizations: orgs });
  const page = Number(url.searchParams.get("page"));
  if (fail.page === page) return fail.status ? answer({ code: 45, message: "limit" }, fail.status) : Promise.reject(new Error("network"));
  return answer({ code: 0, invoices: books.slice((page - 1) * 200, page * 200), page_context: { page, has_more_page: page * 200 < books.length } });
});

const call = async (path: string, body?: object, who: "TAPI" | "OTHER" = "TAPI") => {
  const r = await app.request(`/api/owner${path}`, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", authorization: `Bearer ${tokens[who]}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await r.text();
  return { status: r.status, text, body: (text.startsWith("{") ? JSON.parse(text) : null) as any };
};
const view = async () => (await call("/books")).body.books;
const saved = async (number: string) => (await db.query<{ id: number; amount: number; paid: number; due: string; status: string }>(
  "select id::int, amount::float8 as amount, amount_paid::float8 as paid, due_date::text as due, status::text as status from invoices where invoice_number = $1 and seller_id = $2", [number, ids.TAPI])).rows[0];
const n = async (sql: string) => Number((await db.query<{ n: number }>(`select count(*)::int as n from ${sql}`)).rows[0]!.n);
const connect = async () => {
  const { url } = (await call("/books/zoho", {})).body;
  return call("/books/zoho/finish", { code: "one-time", state: new URL(url).searchParams.get("state") });
};
/** Hours later, the scheduler reads again. */
const later = async (hours = 7) => { clock = new Date(+clock + hours * HOUR); return readDueBooks(db, zoho, clock, async () => {}); };
const started = async () => { await connect(); await call("/books/read", { source: "zoho" }); return (await call("/books/approve", { source: "zoho" })).body.result; };

beforeEach(async () => {
  clock = new Date("2026-12-24T11:00:00+05:30");
  db = fromPglite(new PGlite());
  await migrate(db);
  books = [bill(1), bill(2, { status: "partially_paid", balance: 400 }), bill(3, { status: "paid", balance: 0, last_payment_date: "2026-12-10" })];
  orgs = [{ organization_id: "10229182", name: "Tapi Weaves", currency_code: "INR" }];
  fail = {}; asked = [];
  const secret = new Uint8Array(32);
  zoho = zohoBooks(zohoConfig(ENV)!, secret, fakeZoho as never);
  app = createApp({ db, authSecret: secret, gateway, zoho, now: () => clock, publicBaseUrl: "https://api.test", tokenTtl: "90d" });
  ids = {} as typeof ids; tokens = {} as typeof tokens;
  for (const code of ["TAPI", "OTHER"] as const) {
    ids[code] = await upsertSeller(db, { ...DEMO_SELLER, code, udyamNumber: null });
    await setOwnerPin(db, ids[code], "2468", "Owner");
    const r = await app.request("/api/owner/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, pin: "2468" }) });
    tokens[code] = ((await r.json()) as { token: string }).token;
  }
}, 60_000);

it("Zoho: saves nothing before the owner has checked, then takes new bills and payments by itself, once", async () => {
  expect((await connect()).status).toBe(200);
  expect((await getBookConnection(db, ids.TAPI, "zoho"))!.secret).not.toContain("refresh-1");
  books.push(bill(4, { status: "draft" }), bill(5, { status: "void" }), bill(6, { currency_code: "USD" }));
  await call("/books/read", { source: "zoho" });
  let v = await view();
  expect(v).toMatchObject({ source: "zoho", account: "Tapi Weaves", approved: false, latest: { bills: 4, owedInBooks: 1400, fresh: 3, differences: [] } });
  expect(v.latest.rejected).toMatchObject([{ number: "INV-6", reason: expect.stringContaining("Only INR") }]);
  expect(await n("invoices")).toBe(0);
  await later(); // before approval the scheduler leaves it alone too
  expect(await n("invoices")).toBe(0);

  expect((await call("/books/approve", { source: "zoho" })).body.result).toMatchObject({ added: 3, updated: 0, waiting: 0 });
  expect(await saved("INV2")).toMatchObject({ amount: 1000, paid: 600, status: "part_paid" });
  expect(await saved("INV3")).toMatchObject({ status: "paid" });
  expect((await call("/books/approve", { source: "zoho" })).status).toBe(409);

  books[1] = bill(2, { status: "paid", balance: 0, last_payment_date: "2026-12-23" });
  books.push(bill(7));
  expect(await later()).toBe(0);
  expect(await saved("INV2")).toMatchObject({ paid: 1000, status: "paid" });
  expect(await saved("INV7")).toBeTruthy();
  const before = [await n("invoices"), await n("invoice_payments"), await n("invoice_intake_batches"), await n("invoice_reminders")];
  await later(); await later();
  expect([await n("invoices"), await n("invoice_payments"), await n("invoice_intake_batches"), await n("invoice_reminders")]).toEqual(before);
  // Only questions were asked of the books, with the token in a header or a body and never in an address.
  expect(asked.every((a) => /\/(token|organizations|invoices)$/.test(new URL(a.url).pathname) && !/refresh-1|client-secret|access-1/.test(a.url))).toBe(true);
});

it("shows what a person changed here, and never overwrites it unseen", async () => {
  books = [1, 2, 3, 4, 5].map((i) => bill(i));
  await started();
  const id = async (i: number) => (await saved(`INV${i}`))!.id;
  // Corrected by hand here; cash recorded here while the books show another part payment; settled here; renumbered; gone.
  expect((await call(`/bills/${await id(1)}/correct`, { invoiceDate: "2026-12-01", dueDate: "2026-12-30", amount: "1000", reason: "Agreed on the phone" })).status).toBe(200);
  const pay = async (i: number, amount: string) => expect((await call(`/bills/${await id(i)}/payments`, { submission: crypto.randomUUID(), method: "cash", amount, paidOn: "2026-12-24", received: true })).status).toBe(200);
  await pay(2, "300"); await pay(3, "1000");
  books[1] = bill(2, { status: "partially_paid", balance: 500 });
  books[3] = bill(4, { invoice_number: "NEW-4" });
  books.pop();
  await later();
  const v = await view();
  const kinds = Object.fromEntries(v.latest.differences.map((d: any) => [d.number, [d.kind, d.can]]));
  expect(kinds).toEqual({ INV1: ["details", "use-books"], INV2: ["received", null], INV3: ["paid-here", null], INV4: ["renumbered", null], INV5: ["missing", "mark-paid"] });
  expect(await saved("INV1")).toMatchObject({ due: "2026-12-30" });
  expect(await saved("INV2")).toMatchObject({ paid: 300 });
  expect(await saved("NEW4")).toBeUndefined();

  const settle = (d: any, more: object, who?: "OTHER") => call("/books/settle", { source: "zoho", sourceId: d.sourceId, mark: d.mark, ...more }, who);
  const d = Object.fromEntries(v.latest.differences.map((x: any) => [x.number, x]));
  expect((await settle(d.INV1, { choice: "use-books" }, "OTHER")).status).toBe(409);
  expect((await settle(d.INV2, { choice: "use-books" })).status).toBe(409);
  expect((await settle(d.INV1, { choice: "use-books" })).status).toBe(200);
  expect(await saved("INV1")).toMatchObject({ due: "2026-12-20" });
  expect((await settle(d.INV5, { choice: "mark-paid", paidOn: "2027-01-01" })).status).toBe(409);
  expect((await settle(d.INV5, { choice: "mark-paid", paidOn: "2026-12-22" })).status).toBe(200);
  expect(await saved("INV5")).toMatchObject({ status: "paid", paid: 1000 });
  for (const k of ["INV2", "INV3", "INV4"]) expect((await settle(d[k], { choice: "keep" })).status).toBe(200);
  await later();
  expect((await view()).latest.differences).toEqual([]);
  // A newer change in the books is a new question, and the old answer does not fit it.
  books[1] = bill(2, { status: "partially_paid", balance: 100 });
  await later();
  expect((await view()).latest.differences.map((x: any) => x.number)).toEqual(["INV2"]);
  expect((await settle(d.INV2, { choice: "keep" })).status).toBe(409);
});

it("a read that stops halfway changes nothing, and lost access waits for the owner", async () => {
  books = Array.from({ length: 450 }, (_, i) => bill(i + 1));
  expect(await started()).toMatchObject({ added: 450 });
  books.push(bill(451));
  for (const [how, problem] of [[{ page: 3 }, "unreachable"], [{ page: 2, status: 429 }, "busy"], [{ token: { error: "invalid_code" } }, "access"]] as const) {
    await db.query("update book_connections set problem = null");
    fail = how;
    await later();
    expect(await view()).toMatchObject({ problem, latest: { bills: 450, differences: [] } });
    expect(await n("invoices")).toBe(450);
  }
  expect(await dueBookConnections(db, new Date(+clock + 99 * HOUR))).toEqual([]);
  fail = {};
  await connect(); // same organization: goes on without a second first check
  await later();
  expect(await n("invoices")).toBe(451);
  books = [];
  await later();
  expect(await view()).toMatchObject({ problem: "empty", latest: { differences: [] } });
});

it("pause and disconnect stop reading, also while a read is under way", async () => {
  await started();
  await call("/books/pause", { source: "zoho", paused: true });
  const calls = asked.length;
  await later();
  expect(asked.length).toBe(calls);
  expect((await call("/books/read", { source: "zoho" })).body.message).toContain("paused");
  await call("/books/pause", { source: "zoho", paused: false });
  books.push(bill(8));
  fakeZoho.mockImplementationOnce(async () => { await call("/books/disconnect", { source: "zoho" }); return answer({ access_token: "a" }); });
  await later();
  expect(await saved("INV8")).toBeUndefined();
  expect(await view()).toBeNull();
  expect(await saved("INV1")).toBeTruthy(); // the bills stay
  expect(asked.some((a) => a.url.endsWith("/revoke") && a.body.includes("refresh-1"))).toBe(true);
  expect(await n("book_bills")).toBe(0);
});

it("a connection belongs to one business and one sign-in", async () => {
  const state = new URL((await call("/books/zoho", {})).body.url).searchParams.get("state");
  expect((await call("/books/zoho/finish", { code: "x", state }, "OTHER")).status).toBe(409);
  clock = new Date(+clock + 11 * 60_000);
  expect((await call("/books/zoho/finish", { code: "x", state })).status).toBe(409);
  orgs.push({ organization_id: "2", name: "Second", currency_code: "INR" }, { organization_id: "3", name: "Dollars", currency_code: "USD" });
  await connect();
  expect((await view()).choices.map((x: any) => x.name)).toEqual(["Tapi Weaves", "Second"]);
  expect((await call("/books/zoho/choose", { id: "3" })).status).toBe(404);
  expect((await call("/books/zoho/choose", { id: "2" })).status).toBe(200);
  expect((await view()).account).toBe("Second");
  expect((await call("/books", undefined, "OTHER")).body.books).toBeNull();
  expect((await call("/books/tally", { company: "X" })).body.message).toContain("Disconnect Zoho Books first");
  expect((await call("/books/practice", {})).status).toBe(409);
  // A server key that changed makes the stored access useless, and says so.
  const other = zohoBooks(zohoConfig(ENV)!, new Uint8Array(32).fill(1), fakeZoho as never);
  await expect(other.read((await getBookConnection(db, ids.TAPI, "zoho"))!)).rejects.toMatchObject({ problem: "access" });
});

const TALLY = (rows: Array<[ref: string, party: string, date: string, due: string, closing: string, opening?: string]>) => `<ENVELOPE>\r\n${rows.map(([ref, party, date, due, cl, op]) =>
  ` <BILLFIXED>\r\n  <BILLDATE>${date}</BILLDATE>\r\n  <BILLREF>${ref}</BILLREF>\r\n  <BILLPARTY>${party}</BILLPARTY>\r\n </BILLFIXED>\r\n${op ? ` <BILLOP>${op}</BILLOP>\r\n` : ""} <BILLCL>${cl}</BILLCL>\r\n <BILLDUE>${due}</BILLDUE>\r\n <BILLOVERDUE>4</BILLOVERDUE>\r\n`).join("")}</ENVELOPE>`;

it("Tally: the helper's key sends bills and nothing else", async () => {
  const helper = await call("/books/tally", { company: 'Tapi & "Sons" 100%' });
  expect(helper.text).toContain("<SVCURRENTCOMPANY>Tapi &amp; &quot;Sons&quot; 100%%</SVCURRENTCOMPANY>");
  const key = /Bearer ([\w-]+)/.exec(helper.text)![1]!;
  expect(JSON.stringify((await db.query("select * from book_connections")).rows)).not.toContain(key);
  const send = async (xml: string | Buffer, k = key) => { const r = await app.request("/books/tally", { method: "POST", headers: { authorization: `Bearer ${k}`, "content-type": "text/xml" }, body: xml as never }); return `${r.status} ${await r.text()}`; };
  const first = TALLY([["T/1", "Om &amp; Sons&#4;", "1-Dec-26", "20-Dec-26", "-600.00", "-1000.00"], ["T/2", "Navkar", "1-Dec-26", "21-Dec-26", "-500.00"], ["ADV", "Navkar", "1-Dec-26", "1-Dec-26", "250.00"]]);
  expect(await send(first)).toContain("200 Received 3 bills. Open Rinmukti to check them");
  expect(await n("invoices")).toBe(0);
  expect((await view()).latest).toMatchObject({ fresh: 2, owedInBooks: 1100, rejected: [{ number: "ADV", reason: expect.stringContaining("credit") }] });
  await call("/books/approve", { source: "tally" });
  expect(await saved("T1")).toMatchObject({ amount: 1000, paid: 400 });

  // Tally lists only what is unpaid, so a bill that is gone is a question, not a payment.
  expect(await send(Buffer.from("\uFEFF" + TALLY([["T/1", "Om &amp; Sons", "1-Dec-26", "20-Dec-26", "-100.00", "-1000.00"]]), "utf16le"))).toContain("Done: 0 new, 1 updated, 1 to look at");
  expect(await saved("T1")).toMatchObject({ paid: 900 });
  expect(await saved("T2")).toMatchObject({ status: "open" });
  for (const bad of ["<ENVELOPE></ENVELOPE>", "<RESPONSE>Unknown Request</RESPONSE>", ""]) expect(await send(bad)).toMatch(/^422/);
  expect((await view()).latest.bills).toBe(1);
  expect(await send(first, "x".repeat(43))).toMatch(/^401/);
  expect((await app.request("/api/owner/buyers", { headers: { authorization: `Bearer ${key}` } })).status).toBe(401);
  await call("/books/tally", { company: 'Tapi & "Sons" 100%' }); // a new file ends the old key
  expect(await send(first)).toMatch(/^401/);

  // So does a changed owner PIN: whoever made the file may no longer be welcome.
  const again = /Bearer ([\w-]+)/.exec((await call("/books/tally", { company: "Tapi" })).text)![1]!;
  expect(await send(first, again)).toMatch(/^200/);
  expect(await send(TALLY(Array.from({ length: 10_001 }, (_, i) => [`N${i}`, "Navkar", "1-Dec-26", "2-Dec-26", "-1.00"])), again)).toMatch(/^413 There are more than 10,000/);
  const before = (await getBookConnection(db, ids.TAPI, "tally"))!, who = (await db.query<{ version: number; signIn: string }>(
    'select version, id::text as "signIn" from sign_ins where seller_id = $1 and ended_at is null limit 1', [ids.TAPI])).rows[0]!;
  expect((await call("/me/pin", { current: "2468", next: "835162" })).status).toBe(200);
  // What was already on its way with the old key or the old sign-in is refused too.
  expect(await saveBooks(db, before, [], clock)).toBeNull();
  await expect(pauseBooks(db, ids.TAPI, "tally", false, { actor: "owner:TAPI", memberId: 0, ...who }, clock)).rejects.toThrow("signed out");
  expect(await send(first, again)).toMatch(/^401/);
  expect((await db.query("select secret, problem from book_connections")).rows).toEqual([{ secret: null, problem: "access" }]);
});

it("reads Tally's answer carefully", () => {
  expect(tallyBills(TALLY([["A", "B", "1-Apr-26", "", "-1,23,456.50"]]))).toEqual([{ id: "B|A", number: "A", buyer: "B", date: "1-Apr-26", due: "", pending: "123456.5" }]);
  const began = performance.now();
  expect(tallyBills("<BILLFIXED".repeat(300_000))).toBeNull();
  expect(tallyBills("<BILLFIXED>" + "<BILLREF".repeat(300_000))).toHaveLength(1);
  expect(performance.now() - began).toBeLessThan(2000);
  expect(tallyHelper("X", "https://a/books/tally", "k").split("\r\n").every((l) => l.length < 8000)).toBe(true);
});

it("practice books work for the demo business and remind nobody by themselves", async () => {
  await db.query("update sellers set udyam_number = 'UDYAM-DEMO-1' where id = $1", [ids.TAPI]);
  await ingestInvoiceCsv(db, ids.TAPI, "x.csv", ["invoice_number,buyer_code,buyer_name,buyer_phone,buyer_language,buyer_city,invoice_date,due_date,amount",
    ...[1, 2, 3, 4].map((i) => `P${i},B${i},Buyer ${i},+919876543210,en,Surat,2026-12-01,2026-12-20,1000`)].join("\n"), "2026-12-24");
  await call("/books/practice", {});
  await call("/books/read", { source: "practice" });
  expect((await view()).latest).toMatchObject({ same: 4, fresh: 0 });
  await call("/books/approve", { source: "practice" });
  expect((await call("/books/read", { source: "practice" })).body.result).toMatchObject({ added: 1, updated: 1, waiting: 2 });
  expect((await view()).latest.differences.map((d: any) => d.kind).sort()).toEqual(["details", "missing"]);
  expect(await n("reminder_messages")).toBe(0);
  await runScheduledReminders(db, clock, memoryOutbox(), "http://test");
});

it("a buyer renamed in the books keeps the name here until the owner answers, and gets no second entry", async () => {
  await started();
  const buyers = () => n(`buyers where seller_id = ${ids.TAPI}`), before = await buyers();
  const changes = async () => (await call("/buyers")).body.changes as Array<{ id: number; field: string; saved: string; value: string; source: string }>;
  books = [bill(1, { customer_name: "Buyer One LLP" }), books[1]!, books[2]!];
  await later();
  expect(await changes()).toMatchObject([{ field: "name", saved: "Buyer 1", value: "Buyer One LLP", source: "Zoho Books" }]);
  expect((await view()).latest.differences).toEqual([]);
  // A new bill under the new name is the same buyer's.
  books = [...books, bill(8, { customer_id: "c1", customer_name: "Buyer One LLP" })];
  await later();
  expect(await buyers()).toBe(before);
  const [c] = await changes();
  await call(`/buyer-changes/${c!.id}`, { use: true, value: c!.value });
  await later();
  expect(await changes()).toEqual([]);
  expect((await call("/search?q=INV8")).body.bills[0].buyerName).toBe("Buyer One LLP");
  // One bill moved to somebody new, while the buyer is still in the books, is not a rename.
  books = [bill(1, { customer_id: "c9", customer_name: "Somebody Else" }), ...books.slice(1)];
  await later();
  expect(await changes()).toEqual([]);
  expect((await view()).latest.differences.map((d: any) => d.kind)).toEqual(["buyer"]);
});
