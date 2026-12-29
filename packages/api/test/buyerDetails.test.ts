import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createBill, fromPglite, importInvoices, ingestInvoiceCsv, migrate, mockGateway, setOwnerPin, upsertSeller, type Db } from "@rinmukti/db";
import { guessMapping, parseTable } from "@rinmukti/core";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src";

// M84: one place to edit a buyer, and nothing from a file or the books replaces a saved detail by itself.
// The books themselves are in books.test.ts.
const NOW = new Date("2026-12-24T11:00:00+05:30"), TODAY = "2026-12-24";
let db: Db, one: number, app: ReturnType<typeof createApp>, token: string, other: string, files = 0;
const call = async (path: string, body?: unknown, as = token) => {
  const r = await app.request("/api/owner" + path, { headers: { authorization: as, "content-type": "application/json" }, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as any };
};
const buyer = async (code = "B1") => (await call(`/buyers/${code}`)).body.buyer;
const waiting = async () => (await call("/buyers")).body.changes as Array<{ id: number; code: string; field: string; saved: string | null; value: string; source: string }>;
const short = async () => (await waiting()).map((c) => [c.code, c.field, c.saved, c.value]);
const answer = async (field: string, use: boolean, as = token) => { const c = (await waiting()).find((x) => x.field === field)!; return call(`/buyer-changes/${c.id}`, { use, value: c.value }, as); };
/** A file as an owner uploads it. */
const upload = (headers: string[], ...rows: string[][]) => {
  const p = parseTable([headers, ...rows], 0, guessMapping(headers), {});
  expect(p.rejected).toEqual([]);
  return importInvoices(db, one, { name: "december.xlsx", sha256: `file-${++files}` }, p, TODAY, "owner:ONE");
};
const HEAD = ["Bill No", "Party Name", "Bill Date", "Due Date", "Amount", "Phone", "Email", "GSTIN", "City"];
const row = (no: string, name: string, phone = "", email = "", gstin = "", city = "") => [no, name, "2026-12-01", "2026-12-31", "1000", phone, email, gstin, city];
const GSTIN = "24ABCDE1234F1Z5";

beforeEach(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  app = createApp({ db, authSecret: new TextEncoder().encode("x".repeat(32)), gateway: mockGateway({ publicBaseUrl: "http://test" }), now: () => NOW });
  const login = async (code: string) => "Bearer " + ((await (await app.request("/api/owner/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, pin: "2468" }) })).json()) as any).token;
  for (const code of ["ONE", "TWO"]) {
    const id = await upsertSeller(db, { ...DEMO_SELLER, code, udyamNumber: null });
    await setOwnerPin(db, id, "2468", "Owner");
    if (code === "ONE") one = id;
    await ingestInvoiceCsv(db, id, "a.csv", "invoice_number,buyer_code,buyer_name,buyer_phone,buyer_language,buyer_city,invoice_date,due_date,amount,amount_paid,paid_on\nA1,B1,Mehta Fabrics,+919876543210,en,Surat,2026-11-01,2026-12-01,3000,0,\nA2,B2,Om Traders,+919876543211,en,Surat,2026-11-01,2026-12-05,12000,0,\n", TODAY);
  }
  token = await login("ONE"); other = await login("TWO");
});
afterEach(() => db.close());

it("one edit is on every page, and the log says which details changed but not their values", async () => {
  const r = await call("/buyers/b1/details", { name: "Mehta Textiles", contact: "Asha Mehta", phone: "98250 12345", email: "asha@mehta.in", gstin: GSTIN.toLowerCase(), city: "Surat", language: "gu" });
  expect(r.body).toEqual({ changed: ["name", "contact", "phone", "email", "gstin", "language"] });
  expect(await buyer()).toMatchObject({ name: "Mehta Textiles", contact: "Asha Mehta", phone: "+919825012345", email: "asha@mehta.in", gstin: GSTIN, city: "Surat", language: "gu" });
  for (const path of ["/buyers", "/receivables", "/search?q=mehta", "/buyers/B1/statement?from=2026-12-01&to=2026-12-24", "/credit", "/recovery"]) {
    const text = JSON.stringify((await call(path)).body);
    expect([path, text.includes("Mehta Textiles"), text.includes("Mehta Fabrics")]).toEqual([path, true, false]);
  }
  const log = JSON.stringify((await db.query("select payload from audit_log where action = 'buyer.details_changed'")).rows);
  expect(log).not.toMatch(/9825012345|asha|24ABCDE/i);
  expect((await call("/history?group=buyers")).body.items[0].text.en).toEqual({ text: "Buyer's details changed", detail: "Name, Contact person, Phone, Email, GSTIN, Language" });
  expect((await call("/buyers/B1/details", { name: "Mehta Textiles" })).body).toEqual({ changed: [] });
});

it("refuses wrong details and saves none of them", async () => {
  for (const [body, message] of [
    [{ name: " " }, /name/], [{ name: "..." }, /name/], [{ name: "Om Traders" }, /Another buyer/], [{ name: "M/s. OM TRADERS" }, /Another buyer/], [{ phone: "123" }, /10-digit/],
    [{ email: "asha" }, /email/], [{ gstin: "24ABC" }, /GSTIN/], [{ city: "<b>" }, /city/], [{ city: "Pune", phone: "12" }, /10-digit/],
  ] as const) {
    const r = await call("/buyers/B1/details", body);
    expect([body, r.status >= 400 && r.status < 500, message.test(r.body.message)]).toEqual([body, true, true]);
  }
  expect((await call("/buyers/B1/details", { language: "fr" })).status).toBe(400);
  expect((await call("/buyers/B1/details", { credit: "1" })).status).toBe(400);
  expect((await call("/buyers/NONE/details", { city: "Pune" })).status).toBe(404);
  expect(await buyer()).toMatchObject({ name: "Mehta Fabrics", phone: "+919876543210", city: "Surat", email: null });
});

it("a file fills blanks, and what differs waits for the owner", async () => {
  await upload(HEAD, row("N1", "M/s. MEHTA FABRICS", "9000000001", "asha@mehta.in", GSTIN, "surat"));
  expect(await buyer()).toMatchObject({ name: "Mehta Fabrics", phone: "+919876543210", email: "asha@mehta.in", gstin: GSTIN, city: "Surat" });
  expect(await short()).toEqual([["B1", "phone", "+919876543210", "+919000000001"]]); // a different spelling is not a change
  expect((await waiting())[0]!.source).toBe("december.xlsx");
  expect((await call("/menu")).body.buyerChanges).toBe(1);
  expect((await call("/buyers/B1")).body.changes).toHaveLength(1);

  // The newest value waits, and an answer to the earlier one is refused.
  const early = (await waiting())[0]!;
  await upload(HEAD, row("N2", "Mehta Fabrics", "9000000002"));
  expect(await short()).toEqual([["B1", "phone", "+919876543210", "+919000000002"]]);
  expect((await call(`/buyer-changes/${early.id}`, { use: true, value: early.value })).status).toBeGreaterThanOrEqual(400);
  expect((await call(`/buyer-changes/${(await waiting())[0]!.id}`, { use: true, value: early.value })).status).toBeGreaterThanOrEqual(400);

  expect((await answer("phone", true)).status).toBe(200);
  expect((await buyer()).phone).toBe("+919000000002");
  await upload(HEAD, row("N3", "Mehta Fabrics", "9876543210")); // the number from before
  expect(await waiting()).toEqual([]);
  expect((await call("/history?group=buyers")).body.items[0].text.en.detail).toBe("Phone. From december.xlsx");
});

it("a detail the owner did not want is never asked again, nor put back into a field they emptied", async () => {
  await upload(HEAD, row("N1", "Mehta Fabrics", "9000000001"));
  expect((await answer("phone", false)).status).toBe(200);
  expect((await buyer()).phone).toBe("+919876543210");
  await upload(HEAD, row("N2", "Mehta Fabrics", "9000000001"));
  expect(await waiting()).toEqual([]);
  await call("/buyers/B1/details", { phone: "" });
  await upload(HEAD, row("N3", "Mehta Fabrics", "9876543210"));
  expect((await buyer()).phone).toBeNull();
  expect((await call("/history?group=buyers")).body.items[1].text.en.text).toBe("Kept the buyer's details as they are here, although december.xlsx differs");
});

it("typing the detail by hand answers what was waiting for it", async () => {
  await upload(HEAD, row("N1", "Mehta Fabrics", "9000000001", "", "", "Pune"));
  await call("/buyers/B1/details", { phone: "9000000009" });
  expect(await short()).toEqual([["B1", "city", "Surat", "Pune"]]);
});

it("after a rename, files with the old name still find the buyer", async () => {
  await call("/buyers/B1/details", { name: "Mehta Textiles" });
  await upload(HEAD, row("N1", "Mehta Fabrics"));
  expect((await db.query("select 1 from buyers where seller_id = $1", [one])).rows).toHaveLength(2);
  expect((await call("/receivables?q=N1")).body.items.find((i: any) => i.invoiceNumber === "N1").buyerName).toBe("Mehta Textiles");
  expect(await waiting()).toEqual([]);
  // The same firm typed as a new buyer under its old name is pointed out too.
  await expect(createBill(db, one, { newBuyer: { name: "Mehta Fabrics" }, number: "T1", invoiceDate: "2026-12-01", dueDate: "2026-12-31", amount: "500" }, "s1", TODAY, "owner:ONE")).rejects.toThrow(/You already have Mehta Textiles/);
  await createBill(db, one, { buyerCode: "B1", number: "T2", invoiceDate: "2026-12-01", dueDate: "2026-12-31", amount: "500" }, "s2", TODAY, "owner:ONE");
  expect(await waiting()).toEqual([]);
  // A new buyer may take the old name. Then it is theirs.
  await call("/buyers/B2/details", { name: "Mehta Fabrics" });
  await upload(HEAD, row("N2", "Mehta Fabrics"));
  expect((await call("/receivables?q=N2")).body.items.find((i: any) => i.invoiceNumber === "N2").buyerCode).toBe("B2");
});

it("another business can neither see nor answer", async () => {
  await upload(HEAD, row("N1", "Mehta Fabrics", "9000000001"));
  expect((await call("/buyers", undefined, other)).body.changes).toEqual([]);
  expect((await answer("phone", true, other)).status).toBeGreaterThanOrEqual(400);
  expect(await waiting()).toHaveLength(1);
});

it("adds a buyer by hand, once, and the next file finds them", async () => {
  const r = await call("/buyers", { name: "Sai Silk Mills", phone: "98250 12345", email: "", city: "Surat", language: "gu" });
  expect(r).toEqual({ status: 201, body: { code: "SAISILKMILLS" } });
  expect(await buyer("SAISILKMILLS")).toMatchObject({ name: "Sai Silk Mills", phone: "+919825012345", email: null, city: "Surat", language: "gu" });
  expect((await call("/buyers", { name: "M/s. SAI SILK MILLS" })).body.message).toBe("You already have Sai Silk Mills (SAISILKMILLS). Open them from Buyers.");
  for (const body of [{}, { name: " " }, { name: "New One", phone: "12" }, { name: "New One", gstin: "X" }]) expect((await call("/buyers", body)).status).toBe(400);
  expect((await call("/buyers", { name: "Sai Silk Mills" }, other)).status).toBe(201); // each business has its own

  await upload(HEAD, row("S1", "SAI SILK MILLS"));
  await upload(["Party Code", ...HEAD], ["P77", ...row("S2", "Sai Silk Mills")]);
  const all = (await call("/buyers")).body.buyers.filter((b: any) => /sai/i.test(b.name));
  expect(all).toMatchObject([{ buyerCode: "SAISILKMILLS", openInvoices: 2 }]);
  expect((await db.query("select action, payload from audit_log where action = 'buyer.added'")).rows).toHaveLength(2);
});

it("keeps optional terms local to new bills and preserves omitted details", async () => {
  const business = { legalName: "Silk Co", businessType: "Partnership", registeredAddress: "12 Private Road", udyamReference: "Example reference", preferredDays: "14" };
  expect((await call("/buyers", { name: "Silk", ...business })).status).toBe(201);
  expect((await call("/buyers/SILK")).body.business).toEqual(business);
  expect((await call("/buyers/B1/details", business)).status).toBe(200);
  await call("/buyers/B1/details", { city: "Pune" });
  expect((await call("/buyers/B1")).body.business).toEqual(business);
  expect((await call("/buyers/B1", undefined, other)).body.business.legalName).toBeNull();
  expect((await call("/buyers/B1/details", { preferredDays: "181", legalName: "Bad edit" })).status).toBe(400);
  const input = { buyerCode: "B1", invoiceDate: "2026-12-01", amount: "500" };
  await createBill(db, one, { ...input, number: "T1" }, "s1", TODAY, "owner:ONE");
  await createBill(db, one, { ...input, number: "T2", dueDate: "2026-12-31" }, "s2", TODAY, "owner:ONE");
  await call("/buyers/B1/details", { preferredDays: "", registeredAddress: "" });
  expect((await call("/buyers/B1")).body.business).toEqual({ ...business, preferredDays: null, registeredAddress: null });
  const bills = await db.query("select due_date::text as due from invoices where seller_id=$1 and invoice_number in ('A1','T1','T2') order by invoice_number", [one]);
  expect(bills.rows).toEqual([{ due: "2026-12-01" }, { due: "2026-12-15" }, { due: "2026-12-31" }]);
  expect(JSON.stringify((await call("/history?group=buyers")).body)).not.toContain("Private Road");
});

it("compares a PAN once without writing or returning it", async () => {
  const path = "/buyers/B1/check-pan", pan = "Z".repeat(5) + "0".repeat(4) + "Z";
  expect((await call(path, { pan })).body).toEqual({ result: "unavailable" });
  await call("/buyers/B1/details", { gstin: GSTIN });
  expect((await call(path, { pan: GSTIN.slice(2, 12).toLowerCase() })).body).toEqual({ result: "match" });
  expect((await call(path, { pan })).body).toEqual({ result: "mismatch" });
  for (const r of [await call(path, { pan: pan + "!" }), await call("/buyers/B1/details", { pan }), await call("/buyers", { name: "Silk", pan })]) {
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).not.toContain(pan);
  }
  expect((await call(path, { pan }, other)).body.result).toBe("unavailable");
  for (const table of ["buyers", "audit_log", "buyer_changes"]) expect(JSON.stringify((await db.query("select * from " + table)).rows)).not.toContain(pan);
});

it("keeps format, comparison and owner evidence separate and rejects a late review", async () => {
  const path = "/buyers/B1/identity";
  const read = async () => (await call(path)).body;
  expect(await read()).toMatchObject({ format: "missing", history: [], duplicates: [] });
  await db.query("update buyers set gstin='bad' where seller_id=$1 and buyer_code='B1'", [one]);
  expect((await read()).format).toBe("invalid");
  await call("/buyers/B1/details", { gstin: GSTIN, legalName: "Registered Business" });
  const { version } = await read();
  expect(await read()).toMatchObject({ name: "Mehta Fabrics", legalName: "Registered Business", format: "valid", history: [] });
  const review = { version, source: "gst", outcome: "checked" };
  const pan = GSTIN.slice(2,12);
  for (const invalid of [{ ...review, source: "provider", outcome: "verified" }, { ...review, pan }, { version, source: "comparison", pan: pan+"!" }]) {
    const r = await call(path, invalid);
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).not.toContain(pan);
  }
  expect((await call(path, { version, source: "comparison", pan })).body.result).toBe("match");
  expect((await call(path, { version, source: "comparison", pan: "X"+pan.slice(1) })).body.result).toBe("mismatch");
  expect((await call(path, { ...review, source: "pan", outcome: "unavailable" })).status).toBe(200);
  expect((await call(path, review)).status).toBe(200);
  await call("/buyers/B1/details", { preferredDays: "0", phone: "" });
  const h = (await read()).history;
  expect(h.map((c: any) => c.outcome)).toEqual(["checked","unavailable","mismatch","match"]);
  expect(h[0]).toMatchObject({ source: "gst", actor: "owner:ONE", at: NOW.toISOString(), stale: false });
  expect(JSON.stringify(h)).not.toContain(pan);
  expect((await call(path, undefined, other)).body.history).toEqual([]);
  expect((await call("/buyers/B1")).body).not.toHaveProperty("history");
  await call("/buyers/B1/details", { legalName: "Different Business" });
  await call("/buyers/B1/details", { legalName: "Registered Business" });
  expect((await call(path, review)).status).toBe(409);
  expect((await read()).history.map((c: any) => c.stale)).toEqual([true,true,true,true]);
});

it("reviews exact GSTIN repeats within a business and reopens the pair after an edit", async () => {
  const read = async (code: string) => (await call("/buyers/"+code+"/identity")).body;
  await call("/buyers/B1/details", { gstin: GSTIN });
  await call("/buyers/B1/details", { gstin: GSTIN }, other);
  await call("/buyers/B2/details", { gstin: GSTIN.slice(0,12)+"2Z5" });
  expect((await read("B1")).duplicates).toEqual([]);
  await call("/buyers/B2/details", { gstin: GSTIN });
  const { duplicates, version } = await read("B1");
  expect(duplicates).toEqual([{ name: "Om Traders", code: "B2", version: expect.any(Number) }]);
  const request = { source: "duplicate", version, other: "B2", otherVersion: duplicates[0].version };
  const dismiss = () => call("/buyers/B1/identity", request);
  expect((await dismiss()).status).toBe(200);
  expect((await read("B1")).duplicates).toEqual([]);
  expect((await read("B2")).duplicates).toEqual([]);
  await call("/buyers/B2/details", { name: "Other branch" });
  expect((await dismiss()).status).toBe(409);
  expect((await read("B1")).duplicates).toHaveLength(1);
  await call("/buyers/B2/details", { gstin: "" });
  expect((await read("B1")).duplicates).toEqual([]);
});
