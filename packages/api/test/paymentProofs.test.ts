import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  exportBusiness, fromPglite, getNotices, ingestInvoiceCsv, listBuyerChanges, memoryOutbox, migrate, runScheduledReminders, mockGateway, setOwnerPin, upsertSeller, verifyAuditLog, voiceDesk, type Db,
} from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src";

const AT = new Date("2026-12-24T11:00:00+05:30");
const LINK = "mehta-link-token";
let db: Db;
let app: ReturnType<typeof createApp>;
let clock = AT;
const owner: Record<string, string> = {};
const seller: Record<string, number> = {};
let n = 0;
const png = () => Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from(`picture ${++n}`)]);

const api = async (path: string, body?: object, code = "TAPI") => {
  const r = await app.request(`/api/owner${path}`, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", authorization: `Bearer ${owner[code]}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: (await r.json()) as any };
};
const page = async (path: string, cookie = "") => { const r = await app.request(path, { headers: { cookie } }); return { status: r.status, html: await r.text() }; };
const bill = async (number: string) => (await db.query<{ id: number; paid: number; status: string }>("select id::int, amount_paid::float8 as paid, status::text from invoices where invoice_number = $1", [number])).rows[0]!;
const send = async (bills: string[], over: Record<string, string> = {}, file: Buffer = png(), link = LINK) => {
  const f = new FormData();
  for (const b of bills) f.append("invoice", String((await bill(b)).id));
  for (const [k, v] of Object.entries({ amount: "1,000", date: "2026-12-23", method: "bank", reference: `UTR90000${n}`, ...over })) f.append(k, v);
  f.append("file", new File([new Uint8Array(file)], "a.png"));
  const r = await app.request(`/b/${link}/proof`, { method: "POST", body: f });
  return { status: r.status, html: await r.text() };
};
const proofs = async (code = "TAPI") => (await api("/payment-proofs", undefined, code)).body.proofs as any[];
const facts = (p: any, over = {}) => ({ method: p.method, amount: String(p.paise / 100), paidOn: p.paidOn, reference: p.reference ?? "", received: true, ...over });

beforeAll(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  app = createApp({ db, authSecret: new TextEncoder().encode("x".repeat(32)), gateway: mockGateway({ publicBaseUrl: "http://test" }), now: () => clock, maxUploadBytes: 50_000 });
  const head = "invoice_number,buyer_code,buyer_name,buyer_phone,buyer_language,buyer_city,invoice_date,due_date,amount,amount_paid,paid_on";
  for (const [code, rows] of [
    ["TAPI", ["OLD1,B1,Mehta,+919876543210,en,Surat,2026-09-01,2026-10-01,700,700,2026-10-05", ...["A1", "A2", "A3", "A4", "A5", "A6"].map((b) => `${b},B1,Mehta,+919876543210,en,Surat,2026-11-20,2026-12-20,1000,0,`)]],
    ["OTHER", ["Z1,X1,Zed,+919876543212,en,Surat,2026-11-20,2026-12-21,900,0,"]],
  ] as const) {
    const id = (seller[code] = await upsertSeller(db, { ...DEMO_SELLER, code, udyamNumber: null }));
    await setOwnerPin(db, id, "2468", "First Owner");
    await ingestInvoiceCsv(db, id, "x.csv", [head, ...rows].join("\n"), "2026-12-24");
    owner[code] = (await api("/login", { code, pin: "2468" })).body.token;
  }
  await db.query("update buyers set pay_token = $1 where buyer_code = 'B1'", [LINK]);
}, 60_000);
beforeEach(() => { clock = AT; });
afterAll(() => db.close());

it("counts nothing until the business has seen the money, then records and signs it once", async () => {
  expect((await send(["A1"])).status).toBe(303);
  expect(await bill("A1")).toMatchObject({ paid: 0, status: "open" });
  expect((await page(`/b/${LINK}`)).html).toContain("to check</b>");
  const [p] = await proofs();
  expect(p).toMatchObject({ state: "waiting", paise: 100_000, buyerCode: "B1", recorded: false, bills: [{ number: "A1", owedPaise: 100_000 }] });
  expect((await api("/menu")).body.paymentProofs).toBe(1);
  expect((await getNotices(db, seller.TAPI!, "2026-12-24")).items.filter((i) => i.kind === "proof")).toHaveLength(1);

  expect((await api(`/payment-proofs/${p.id}/verify`, facts(p, { received: false }))).status).toBe(400);
  expect((await api(`/payment-proofs/${p.id}/verify`, facts(p))).status).toBe(200);
  expect(await bill("A1")).toMatchObject({ paid: 1000, status: "paid" });
  expect((await api(`/payment-proofs/${p.id}/verify`, facts(p))).status).toBe(409);

  const { signature } = (await proofs())[0];
  const record = await page(`/v/${signature}`);
  expect(record.html).toContain("CHECKED AND SIGNED");
  expect(record.html).toContain("₹1,000.00");
  expect((await page(`/v/${"A".repeat(43)}`)).status).toBe(404);
  // Anything altered later no longer matches the signature.
  for (const change of ["reference = 'CHANGED1'", "method = 'cash'", "amount_paise = amount_paise + 1", "paid_on = paid_on - 1", `allocations = jsonb_set(allocations, '{0,number}', '"FAKE9"')`]) {
    const before = (await db.query<any>("select o.* from offline_payments o join payment_proofs p on p.offline_payment_id = o.id where p.id = $1", [p.id])).rows[0];
    await db.query(`update offline_payments set ${change} where id = $1`, [before.id]);
    const changed = await page(`/v/${signature}`);
    expect([change, changed.html.includes("CHANGED AFTER SIGNING"), changed.html.includes("CHECKED AND SIGNED")]).toEqual([change, true, false]);
    await db.query("update offline_payments set reference = $2, method = $3, amount_paise = $4, paid_on = $5, allocations = $6 where id = $1", [before.id, before.reference, before.method, before.amount_paise, before.paid_on, JSON.stringify(before.allocations)]);
    expect((await page(`/v/${signature}`)).html).toContain("CHECKED AND SIGNED");
  }
});

it("shows a payment that was taken back", async () => {
  await send(["A2"], { date: "2026-12-22" });
  const p = (await proofs())[0];
  // The same amount as a payment one day later, so it asks first.
  expect((await api(`/payment-proofs/${p.id}/verify`, facts(p))).body.question).toMatch(/already has a payment/);
  const { body } = await api(`/payment-proofs/${p.id}/verify`, facts(p, { separate: true }));
  await api(`/payments/${body.id}/undo`, { reason: "Cheque bounced" });
  const { signature } = (await proofs()).find((x) => x.id === p.id);
  expect((await page(`/v/${signature}`)).html).toContain("TAKEN BACK");
  expect((await page(`/b/${LINK}`)).html).toContain("Taken back by");
  expect(await bill("A2")).toMatchObject({ paid: 0 });
});

it("asks before the same money is counted twice, and signs a payment that is already recorded", async () => {
  const a3 = (await bill("A3")).id;
  const typed = { submission: crypto.randomUUID(), method: "bank", amount: "400", paidOn: "2026-12-21", reference: "UTR777111", received: true };
  const saved = (await api(`/bills/${a3}/payments`, typed)).body.id;
  await send(["A3"], { amount: "400", date: "2026-12-21", reference: "UTR777222" });
  let p = (await proofs())[0];
  expect((await api(`/payment-proofs/${p.id}/verify`, facts(p))).body.question).toMatch(/already has a payment/);
  expect((await bill("A3")).paid).toBe(400);
  await api(`/payment-proofs/${p.id}/refuse`, { answer: "Wrong number, please check it" });

  await send(["A3"], { amount: "400", date: "2026-12-21", reference: "UTR777111" });
  p = (await proofs())[0];
  expect(p.recorded).toBe(true);
  expect((await api(`/payment-proofs/${p.id}/verify`, facts(p))).body).toEqual({ id: saved });
  expect((await bill("A3")).paid).toBe(400);
});

it("refuses with a reason, and the same file may then be sent again", async () => {
  const file = png();
  await send(["A4"], {}, file);
  expect((await send(["A4"])).html).toContain("already waiting to be checked");
  expect((await send(["A5"], {}, file)).html).toContain("already sent");
  const p = (await proofs())[0];
  expect((await api(`/payment-proofs/${p.id}/refuse`, { answer: "no" })).status).toBe(409);
  await api(`/payment-proofs/${p.id}/refuse`, { answer: "No such transfer <b>yet</b>" });
  expect((await page(`/b/${LINK}`)).html).toContain("No such transfer &lt;b&gt;yet&lt;/b&gt;");
  expect((await send(["A4"], {}, file)).status).toBe(303);
});

it("refuses bad files, amounts, dates and bills", async () => {
  for (const [bills, over, file, why] of [
    [["A5"], {}, Buffer.from("<svg onload=alert(1)>"), "Add a photo"], [["A5"], {}, Buffer.alloc(0), "Add a photo"], [["A5"], {}, Buffer.concat([png(), Buffer.alloc(90_000)]), "too large"],
    [["A5"], { amount: "-5" }, png(), "Enter the amount"], [["A5"], { date: "2026-12-30" }, png(), "in the future"], [["A5"], { date: "" }, png(), "Choose the day"],
    [["A5"], { reference: "" }, png(), "Enter the reference"], [[], {}, png(), "Choose the bills"], [["Z1"], {}, png(), "already settled"], [["OLD1"], {}, png(), "already settled"],
  ] as Array<[string[], Record<string, string>, Buffer, string]>) {
    const r = await send(bills, over, file);
    expect([why, r.status, r.html.includes(why)]).toEqual([why, 400, true]);
  }
  expect((await send(["A5"], {}, png(), "nosuchtoken1")).status).toBe(404);
});

it("holds reminders and calls about a bill until its proof is answered, and a later bank statement does not count it again", async () => {
  const a6 = (await bill("A6")).id;
  const reminded = async () => (await db.query("select 1 from reminder_messages where $1 = any(invoice_ids)", [a6])).rows.length;
  const callable = async () => (await voiceDesk(db, seller.TAPI!)).bills.some((b: any) => b.id === a6);
  expect(await callable()).toBe(true);
  await send(["A6"], { amount: "600", date: "2026-12-23", reference: "UTR66554433" });
  expect(await callable()).toBe(false);
  await db.query("update buyers set opted_out_at = null, whatsapp_opt_in = true where buyer_code = 'B1'");
  await db.query("update invoice_reminders set status = 'cancelled', decided_at = now() where invoice_id <> $1", [a6]);
  await db.query("update invoice_reminders set planned_for = '2026-12-24', status = 'planned', decided_at = null where id = (select min(id) from invoice_reminders where invoice_id = $1 and tone <> 'OWNER_CALL')", [a6]);
  await runScheduledReminders(db, clock, memoryOutbox(), "http://test");
  expect(await reminded()).toBe(0);
  expect((await db.query("select 1 from reminder_messages")).rows.length).toBeGreaterThan(0); // the buyer's other bills were not held

  const p = (await proofs()).find((x) => x.reference === "UTR66554433");
  await api(`/payment-proofs/${p.id}/verify`, facts(p, { separate: true }));
  expect((await bill("A6")).paid).toBe(600);
  clock = new Date(AT.getTime() + 86_400_000); // one message a day
  await runScheduledReminders(db, clock, memoryOutbox(), "http://test");
  expect(await reminded()).toBe(1);

  const csv = "Date,Description,Ref No,Withdrawal,Deposit\n23/12/2026,NEFT MEHTA UTR66554433,UTR66554433,,600.00";
  const seen = (await api("/payments/statement/preview", { fileName: "s.csv", data: Buffer.from(csv).toString("base64") })).body;
  expect(seen.lines.map((l: any) => l.state)).toEqual(["done"]);
});

it("keeps one business's proofs from another, and hands over the files in its own download", async () => {
  const p = (await proofs())[0];
  expect(await proofs("OTHER")).toEqual([]);
  expect((await api(`/payment-proofs/${p.id}/file`, undefined, "OTHER")).status).toBe(404);
  expect((await api(`/payment-proofs/${p.id}/verify`, facts(p), "OTHER")).status).toBe(404);
  const file = await app.request(`/api/owner/payment-proofs/${p.id}/file`, { headers: { authorization: `Bearer ${owner.TAPI}` } });
  expect(file.headers.get("content-type")).toBe("image/png");
  const out = (await exportBusiness(db, seller.TAPI!, "2468", AT))!;
  expect(out.proofs.length).toBe((await proofs()).length);
  expect(JSON.stringify(out.tables)).not.toContain((await proofs()).find((x) => x.signature)!.signature);
});

it("lets the buyer choose their language, and waits for the business with every other detail", async () => {
  const at = `/b/${LINK}/history`;
  const post = (path: string, form: Record<string, string>, cookie = "") => app.request(`${at}${path}`, { method: "POST", body: new URLSearchParams(form), headers: { cookie } });
  // Not without the code.
  await post("/language", { language: "gu" });
  await post("/details", { city: "Vapi" });
  expect((await db.query<{ l: string }>("select preferred_language as l from buyers where buyer_code = 'B1'")).rows[0]!.l).toBe("en");
  expect(await listBuyerChanges(db, seller.TAPI!)).toEqual([]);

  const { code } = (await api("/buyers/B1/access", {})).body;
  const cookie = (await post("/open", { code })).headers.get("set-cookie")!.split(";")[0]!;
  const account = await page(at, cookie);
  expect(account.html).toContain("Your account</h1>");
  expect(account.html).toMatch(/Paid on time<\/dt><dd>\d of \d bills/);
  expect(account.html).not.toMatch(/score|risk/i);

  expect((await post("/details", { email: "nonsense" }, cookie)).status).toBe(400);
  expect((await post("/details", { contact: "", phone: "98765 43210", email: "new@buyer.in", gstin: "", city: "Vapi" }, cookie)).status).toBe(303);
  const waiting = await listBuyerChanges(db, seller.TAPI!);
  expect(waiting.map((c) => [c.field, c.value, c.source])).toEqual([["email", "new@buyer.in", "the buyer's page"], ["city", "Vapi", "the buyer's page"]]);
  expect((await page(at, cookie)).html).toContain("to check: Email, City.");
  // Asking again for what was once declined reaches the business again.
  await api(`/buyer-changes/${waiting[1]!.id}`, { use: false, value: "Vapi" });
  await post("/details", { city: "Vapi" }, cookie);
  expect((await listBuyerChanges(db, seller.TAPI!)).map((c) => c.field).sort()).toEqual(["city", "email"]);

  expect((await post("/language", { language: "gu" }, cookie)).headers.get("location")).toContain("lang=gu");
  expect((await db.query<{ l: string }>("select preferred_language as l from buyers where buyer_code = 'B1'")).rows[0]!.l).toBe("gu");
  expect((await verifyAuditLog(db)).ok).toBe(true);
});
