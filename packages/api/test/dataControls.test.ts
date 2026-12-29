/** M63: backup, restore, the owner's download and deletion. Always with a second business present. */
import { PGlite } from "@electric-sql/pglite";
import { strFromU8, unzipSync } from "fflate";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  attachProof, countBusiness, createInvoicePaymentLink, executeDeletion, fromPglite, ingestInvoiceCsv, listDeleted, listDeletions, migrate, mockGateway, outreachHeld,
  OWNED, releaseOutreach, restoreBackup, runScheduledReminders, memoryOutbox, scheduleVoice, setOwnerPin, SHARED, simulateMockPayment, takeBackup, takeCheckedBackup, upsertSeller, verifyAuditLog,
  type Db, type EmailSender,
} from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src/app";
import { createMonitor } from "../src/monitor";

const PASS = "a long enough passphrase";
const DAY = 86_400_000;
const START = new Date("2026-12-24T11:00:00+05:30");
const PROOF = Uint8Array.from([...Buffer.from("%PDF-1.4\n"), 0, 255, 10, 13, ...Buffer.from("\n%%EOF")]);
const gateway = mockGateway({ publicBaseUrl: "http://test" });
const opened: Db[] = [];
let db: Db, app: ReturnType<typeof createApp>, clock: Date;
let ids: Record<"TAPI" | "OTHER", number>;

const fresh = async (ready = false) => { const d = fromPglite(new PGlite()); opened.push(d); if (ready) await migrate(d); return d; };
const n = async (sql: string, on = db) => Number((await on.query<{ n: number }>(`select count(*)::int as n from ${sql}`)).rows[0]!.n);
const call = (path: string, body?: object, token = "") => app.request(`/api/owner${path}`, {
  method: body ? "POST" : "GET", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
const login = async (code: string, more = {}) => ((await (await call("/login", { code, pin: "2468", ...more })).json()) as { token: string }).token;
const said = async (r: Response | Promise<Response>) => { const x = await r; return `${x.status} ${((await x.json()) as { message?: string }).message ?? ""}`; };
const BOOKED = { pin: "2468", code: "TAPI" };

beforeEach(async () => {
  clock = START;
  vi.spyOn(console, "warn").mockImplementation(() => {});
  db = await fresh(true);
  app = createApp({ db, authSecret: new Uint8Array(32), gateway, now: () => clock, publicBaseUrl: "http://test" });
  ids = {} as typeof ids;
  for (const code of ["TAPI", "OTHER"] as const) {
    const id = ids[code] = await upsertSeller(db, { ...DEMO_SELLER, code, legalName: `${code} Textiles`, udyamNumber: null });
    await setOwnerPin(db, id, "2468", `${code} Owner`);
    const head = "invoice_number,buyer_code,buyer_name,buyer_phone,buyer_email,buyer_language,buyer_city,invoice_date,due_date,amount,amount_paid,paid_on";
    await ingestInvoiceCsv(db, id, "x.csv", [head,
      `${code}1,B1,=Mehta ${code},+919876543210,mehta@buyer.in,en,Surat,2026-11-20,2026-12-20,1000.50,0,`,
      `${code}2,B2,Patel ${code},+919876543211,,hi,Surat,2026-11-20,2026-12-21,900,0,`,
      `${code}3,B2,Patel ${code},+919876543211,,hi,Surat,2026-12-20,2027-01-30,700,0,`, `${code}9,B1,Mehta,,,en,Surat,not-a-date,2026-12-20,5,0,`].join("\n"), "2026-12-24");
    const bill = async (number: number) => (await db.query<{ id: number }>("select id::int from invoices where invoice_number = $1", [`${code}${number}`])).rows[0]!.id;
    await attachProof(db, id, await bill(1), "Delivery challan", "../challan पर्ची.pdf", Buffer.from(PROOF), clock);
    await db.query("update buyers set pay_token = $2 where seller_id = $1 and buyer_code = 'B1'", [id, `secrettoken-${code}`]);
    const link = await createInvoicePaymentLink(db, gateway, `secrettoken-${code}`, "all", clock);
    await simulateMockPayment(db, gateway, (await db.query<{ ref: string }>("select provider_link_id as ref from invoice_payment_links where seller_id = $1", [id])).rows[0]!.ref, clock);
    expect(link).toBeTruthy();
    expect((await call("/team", { name: "Ravi", phone: "+919876500000", role: "OWNER", pin: "135790" }, await login(code))).status).toBe(200);
    await scheduleVoice(db, id, { invoice: await bill(2), language: "hi", days: null, date: "2026-12-26", time: "12:00", consent: true } as never, clock);
  }
  await runScheduledReminders(db, clock, memoryOutbox(), "http://test");
}, 60_000);
afterEach(() => { vi.restoreAllMocks(); });
afterAll(async () => { for (const d of opened) await d.close(); });

it("knows every table, so a new one cannot be forgotten in the download or a deletion", async () => {
  const tables = (await db.query<{ t: string }>("select table_name as t from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'")).rows.map((r) => r.t);
  expect([...OWNED.map((o) => o.table), ...SHARED].sort()).toEqual(tables.sort());
  // Anything that looks like a key must be named as secret, or its table left out.
  const risky = (await db.query<{ t: string; c: string }>("select table_name as t, column_name as c from information_schema.columns where table_schema = 'public' and column_name ~ '(hash|token|digest|secret|_url|key)$'")).rows;
  const harmless = ["delivery_evidence.digest", "payment_proofs.digest", "seller_settings.key"]; // fingerprints of files the business has; the name of a rule
  for (const { t, c } of risky) {
    const o = OWNED.find((x) => x.table === t);
    if (o?.file && !harmless.includes(`${t}.${c}`)) expect([t, c, o.secret?.includes(c)]).toEqual([t, c, true]);
  }
});

it("brings everything back into an empty database, and sends nothing until it is released", async () => {
  const b = await takeCheckedBackup(db, PASS);
  expect(b.header.totals).toMatchObject({ invoices: 6, outstanding: "3200.00", receipts: 2, receiptPaise: "200100", proofs: 2, historyIntact: true });
  expect(await n("backups")).toBe(0); // not told to owners before the file is stored
  await b.record();
  for (const secret of ["Mehta", "9876543210", "secrettoken"]) expect(b.file.includes(secret)).toBe(false);

  const copy = await fresh();
  const r = await restoreBackup(copy, b.file, PASS);
  expect(r.header.takenAt).toBe(b.header.takenAt);
  expect(await verifyAuditLog(copy)).toMatchObject({ ok: true });
  expect(Buffer.from((await copy.query<{ content: Uint8Array }>("select content from delivery_evidence limit 1")).rows[0]!.content).equals(Buffer.from(PROOF))).toBe(true);

  // Days later the scheduler runs: reminders, the planned call and an email that was waiting are all due.
  const mail = vi.fn(async () => ({ status: "accepted", ref: "1" }) as const);
  const sender: EmailSender = { name: "resend", dailyLimit: 50, allows: () => true, send: mail };
  await copy.query("update sellers set email_reminders = true, reply_to_email = 'a@b.in'");
  await copy.query("update reminder_messages set delivery = 'sending', provider = 'resend', recipient = 'mehta@buyer.in', subject = 'x', delivery_key = gen_random_uuid(), stop_token = 'stop-token-0001', check_after = $1, next_attempt_at = $1 where id = (select min(id) from reminder_messages)", [START]);
  const later = new Date(START.getTime() + 4 * DAY); // Monday 28 December, 11:00
  const outbox = memoryOutbox();
  const before = [await n("reminder_messages", copy), await n("voice_calls where state = 'scheduled'", copy)];
  expect(before[1]).toBe(2);
  await runScheduledReminders(copy, later, outbox, "http://test", undefined, undefined, sender);
  expect([await n("reminder_messages", copy), await n("voice_calls where state = 'scheduled'", copy)]).toEqual(before);
  expect(outbox.sent).toEqual([]);
  expect(mail).not.toHaveBeenCalled();

  // Everyone signs in again, and pressing the button says why nothing goes out.
  const old = app;
  app = createApp({ db: copy, authSecret: new Uint8Array(32), gateway, now: () => later, publicBaseUrl: "http://test" });
  const token = await login("TAPI");
  expect(await said(call("/reminders/run", {}, token))).toContain("paused while your records are checked");
  expect(((await (await call("/overview", undefined, token)).json()) as { records: { restoredFrom: string } }).records.restoredFrom).toBeTruthy();
  app = old;

  // What was due by now may have gone out after the backup, so it is closed and not sent. New work gets new ids.
  expect(await releaseOutreach(copy, "Asha", later)).toMatchObject({ messages: 1, calls: 2 });
  expect(await outreachHeld(copy)).toBe(false);
  await runScheduledReminders(copy, later, outbox, "http://test", undefined, undefined, sender);
  expect(outbox.sent).toEqual([]);
  expect(mail).not.toHaveBeenCalled();
  expect(await n("invoice_reminders where status = 'planned'", copy)).toBeGreaterThan(0);
  expect(await upsertSeller(copy, { ...DEMO_SELLER, code: "THIRD", udyamNumber: null })).toBeGreaterThan(ids.OTHER);
  expect(await releaseOutreach(copy, "Asha", later)).toBeNull();

  // The same day without the pause does send, so the silence above is the pause and not an empty plan.
  const loose = await fresh();
  await restoreBackup(loose, b.file, PASS);
  await loose.exec("delete from restores");
  await runScheduledReminders(loose, later, memoryOutbox(), "http://test");
  expect(await n("reminder_messages", loose) + await n("voice_calls where state = 'simulated'", loose)).toBeGreaterThan(before[0]!);
}, 60_000);

it("ends sign-ins, codes and invites that were open in the backup", async () => {
  const token = await login("TAPI");
  await call("/team/invites", { role: "VIEWER" }, token);
  const { file } = await takeBackup(db, PASS);
  const copy = await fresh();
  await restoreBackup(copy, file, PASS);
  app = createApp({ db: copy, authSecret: new Uint8Array(32), gateway, now: () => clock });
  expect((await call("/me", undefined, token)).status).toBe(401);
  expect(await n("sign_ins where ended_at is null", copy)).toBe(0);
  expect(await n("invites where cancelled_at is null and used_at is null", copy)).toBe(0);
});

it("refuses a cut-off, changed or foreign file, a wrong passphrase and a database in use, and keeps nothing", async () => {
  const { file } = await takeBackup(db, PASS);
  const target = await fresh();
  const changed = Buffer.from(file); changed[file.length >> 1]! ^= 1;
  for (const [bad, pass] of [[file.subarray(0, file.length - 100), PASS], [file.subarray(0, 20), PASS], [changed, PASS], [Buffer.from("not a backup at all, but long enough to have a header and a tag"), PASS], [file, "another long passphrase"]] as const) {
    await expect(restoreBackup(target, bad, pass)).rejects.toThrow(/does not open|not a complete/);
  }
  await expect(takeBackup(db, "short")).rejects.toThrow(/16 characters/);
  await expect(restoreBackup(db, file, PASS)).rejects.toThrow(/already has records/);
  expect(await n("sellers")).toBe(2);

  // It breaks half way: nothing is left, and the same database can be used for the next try.
  const failing: Db = { ...target, transaction: (fn) => target.transaction((tx) => fn({ ...tx, query: (sql, p) => (/^insert into "sellers"/.test(sql) ? Promise.reject(new Error("connection lost")) : tx.query(sql, p)) })) };
  await expect(restoreBackup(failing, file, PASS)).rejects.toThrow("connection lost");
  expect([await n("sellers", target), await n("buyers", target), await n("audit_log", target)]).toEqual([0, 0, 0]);
  // A row that changes on the way in is noticed.
  const wrong: Db = { ...target, transaction: (fn) => target.transaction((tx) => fn({ ...tx, query: (sql, p) => tx.query(sql, /^insert into "invoices"/.test(sql) ? [String(p![0]).replace("1000.50", "1000.51")] : p) })) };
  await expect(restoreBackup(wrong, file, PASS)).rejects.toThrow(/do not match the backup: invoices/);
  expect(await n("sellers", target)).toBe(0);
  await expect(restoreBackup(target, file, PASS)).resolves.toMatchObject({ deletedAgain: 0 });
}, 60_000);

it("gives the owner everything of theirs, nothing of another business and no secrets", async () => {
  const token = await login("TAPI");
  const res = await call("/data/export", { pin: "2468" }, token);
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toContain("no-store");
  expect(res.headers.get("content-disposition")).toContain("TAPI-records-2026-12-24.zip");
  const zip = unzipSync(new Uint8Array(await res.arrayBuffer()));
  const text = Object.fromEntries(Object.entries(zip).filter(([f]) => !f.startsWith("proof/")).map(([f, b]) => [f, strFromU8(b)]));
  expect(text["bills.csv"]!.trim().split("\r\n")).toHaveLength(4);
  expect(text["buyers.csv"]).not.toMatch(/legal_name|registered_address|business_type|udyam_reference/);
  expect(text["buyers.csv"]).toContain("'=Mehta TAPI"); // a spreadsheet does not run it
  for (const f of ["online-payments-and-receipts", "calls", "messages", "team", "rows-not-imported"]) expect([f, text[`${f}.csv`]!.trim().split("\r\n").length > 1]).toEqual([f, true]);
  expect(text["history.csv"]).toContain("voice_call");
  const proofs = Object.keys(zip).filter((f) => f.startsWith("proof/"));
  expect(proofs).toHaveLength(1);
  expect(proofs[0]).toMatch(/^proof\/\d+-[^/]*challan-पर्ची\.pdf$/);
  expect(Buffer.from(zip[proofs[0]!]!).equals(Buffer.from(PROOF))).toBe(true);

  const everything = Object.values(text).join("\n");
  expect(everything).not.toMatch(/OTHER/);
  const secrets = (await db.query<{ s: string }>(`select owner_pin_hash as s from sellers union all select pin_hash from members union all select pay_token from buyers where pay_token is not null
    union all select receipt_token from invoice_gateway_payments union all select short_url from invoice_payment_links where short_url is not null`)).rows.map((r) => r.s);
  expect(secrets.length).toBeGreaterThan(6);
  for (const s of secrets) expect([s, everything.includes(s)]).toEqual([s, false]);
  expect(await n(`audit_log where action = 'data.exported' and entity_id = '${ids.TAPI}'`)).toBe(1);
});

it("asks for the PIN again, stops guessing, and is only for the owner who registered", async () => {
  const token = await login("TAPI");
  expect((await call("/data", undefined)).status).toBe(401);
  const second = await login("TAPI", { phone: "9876500000", pin: "135790" });
  await call("/me/pin", { current: "135790", next: "864209" }, second);
  const partner = await login("TAPI", { phone: "9876500000", pin: "864209" });
  expect(await said(call("/data/export", { pin: "864209" }, partner))).toContain("Only the owner who registered");
  expect(await said(call("/data/deletion", { pin: "864209", code: "TAPI" }, partner))).toContain("Only the owner who registered");
  // A refusal after the right PIN is not a wrong try.
  for (let i = 0; i < 12; i++) expect(await said(call("/data/deletion", { pin: "2468", code: "OTHER" }, token))).toContain("your own business code");
  expect(await said(call("/data/deletion", BOOKED, token))).toContain("Download your records first");
  let last = "";
  for (let i = 0; i < 12; i++) last = await said(call("/data/export", { pin: "0000" }, token));
  expect(last).toMatch(/^429/);
  expect((await call("/data/export", { pin: "2468" }, token)).status).toBe(429);
  expect(await n("deletion_requests")).toBe(0);
});

it("waits, can be cancelled by any owner, and then removes one business only", async () => {
  const token = await login("TAPI");
  const other = await login("OTHER");
  await call("/data/export", { pin: "2468" }, token);
  expect((await call("/data/deletion", BOOKED, token)).status).toBe(200);
  expect((await call("/data/deletion", BOOKED, token)).status).toBe(200);
  expect(await n("deletion_requests")).toBe(1); // asked twice, booked once
  expect(((await (await call("/overview", undefined, token)).json()) as { records: unknown }).records).toEqual({ deletionOn: new Date(START.getTime() + 14 * DAY).toISOString(), restoredFrom: null });
  expect(((await (await call("/overview", undefined, other)).json()) as { records: unknown }).records).toEqual({ deletionOn: null, restoredFrom: null });
  expect(await said(call("/data/deletion/cancel", {}, other))).toContain("no deletion to cancel");
  const id = (await listDeletions(db))[0]!.id;
  await expect(executeDeletion(db, id, "TAPI", gateway, clock)).rejects.toThrow(/can still cancel/);

  // Another owner of the business stops it.
  const partner = await login("TAPI", { phone: "9876500000", pin: "135790" });
  await call("/me/pin", { current: "135790", next: "864209" }, partner);
  expect((await call("/data/deletion/cancel", {}, await login("TAPI", { phone: "9876500000", pin: "864209" }))).status).toBe(200);
  await expect(executeDeletion(db, id, "TAPI", gateway, new Date(START.getTime() + 20 * DAY))).rejects.toThrow(/cancelled/);

  await call("/data/deletion", BOOKED, token);
  const request = (await listDeletions(db))[0]!.id;
  const old = await takeBackup(db, PASS);
  const planned = await countBusiness(db, ids.TAPI); // the dry run
  const theirs = await countBusiness(db, ids.OTHER);
  const due = new Date(START.getTime() + 15 * DAY);
  await expect(executeDeletion(db, request, "OTHER", gateway, due)).rejects.toThrow(/does not match/);
  await expect(executeDeletion(db, request, "TAPI", gateway, due)).rejects.toThrow(/Take a backup first/);
  await db.query("insert into backups (taken_at, seconds, rows, bytes) values ($1, 1, 1, 1)", [due]);
  await db.query("update voice_calls set state = 'dialing' where invoice_id in (select id from invoices where seller_id = $1)", [ids.TAPI]);
  await expect(executeDeletion(db, request, "TAPI", gateway, due)).rejects.toThrow(/call is in progress/);
  await db.query("update voice_calls set state = 'closed'");
  expect(await countBusiness(db, ids.TAPI)).toMatchObject({ invoices: 3, buyers: 2 }); // every refusal left it alone

  const removed = await executeDeletion(db, request, "TAPI", gateway, due);
  expect(removed).toEqual({ ...planned, delivery_events: removed.delivery_events });
  expect(removed).toMatchObject({ invoices: 3, buyers: 2, gateway_events: 1, delivery_evidence: 1, members: 1 });
  expect(Object.values(await countBusiness(db, ids.TAPI)).every((x) => x === 0)).toBe(true);
  expect(await countBusiness(db, ids.OTHER)).toEqual({ ...theirs, delivery_events: expect.any(Number) });
  expect(await verifyAuditLog(db)).toMatchObject({ ok: true });
  expect((await db.query("select code, legal_name, owner_name, gstin, owner_pin_hash from sellers where id = $1", [ids.TAPI])).rows).toEqual([{ code: "TAPI", legal_name: "Deleted business", owner_name: null, gstin: null, owner_pin_hash: null }]);
  expect((await call("/me", undefined, token)).status).toBe(401);
  expect((await call("/login", { code: "TAPI", pin: "2468" })).status).toBe(401);
  expect((await call("/me", undefined, other)).status).toBe(200);
  expect((await app.request("/b/secrettoken-TAPI")).status).toBe(404);
  await expect(executeDeletion(db, request, "TAPI", gateway, due)).rejects.toThrow(/already carried out/);

  // A backup from before still has the business: it is removed again while restoring, and the other one stays.
  const copy = await fresh();
  expect(await restoreBackup(copy, old.file, PASS, await listDeleted(db))).toMatchObject({ deletedAgain: 1 });
  expect(Object.values(await countBusiness(copy, ids.TAPI)).every((x) => x === 0)).toBe(true);
  expect((await countBusiness(copy, ids.OTHER)).invoices).toBe(3);
  expect(await listDeletions(copy)).toEqual([]);
  expect(await verifyAuditLog(copy)).toMatchObject({ ok: true });
}, 60_000);

it("warns the operator when the daily backup stops", async () => {
  const run = createMonitor(db, { env: {}, gateway, interval: 15 });
  expect((await run()).health.backups).toBe("paused");
  await db.exec("insert into backups (taken_at, seconds, rows, bytes) values (now() - interval '25 hours', 1, 1, 1)");
  expect((await run()).health.backups).toBe("ok");
  await db.exec("update backups set taken_at = now() - interval '27 hours'");
  expect(await run()).toMatchObject({ ok: false, incidents: [{ component: "backups" }] });
});
