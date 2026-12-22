import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { strToU8, zipSync } from "fflate";
import { beforeEach, describe, expect, it } from "vitest";
import { DEMO_SELLER } from "@rinmukti/seed";
import { mockGateway, fromPglite, migrate, runRemindersFor, memoryOutbox, setOwnerPin, upsertSeller, type Db } from "@rinmukti/db";
import { createApp } from "../src/app";
import { mayHideCredits } from "../src/readTable";

const NOW = new Date("2026-12-17T11:00:00+05:30");
const TALLY = readFileSync(new URL("./fixtures/tally-style-bills-receivable.xlsx", import.meta.url));

let db: Db;
let sellerId: number;
let post: (path: string, body: unknown) => Promise<Response>;
beforeEach(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  sellerId = await upsertSeller(db, DEMO_SELLER);
  await setOwnerPin(db, sellerId, "2468", "Owner");
  const app = createApp({ db, authSecret: new TextEncoder().encode("test-secret-test-secret-test-secret"), now: () => NOW, publicBaseUrl: "https://demo.example.com", gateway: mockGateway({ publicBaseUrl: "http://test" }) });
  const json = { "content-type": "application/json" };
  const { token } = (await (await app.request("/api/owner/login", { method: "POST", headers: json, body: JSON.stringify({ code: DEMO_SELLER.code, pin: "2468" }) })).json()) as { token: string };
  post = async (path, body) => app.request(path, { method: "POST", headers: { ...json, authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
});

const b64 = (s: string | Buffer) => Buffer.from(s).toString("base64");
const file = (s: string | Buffer, more = {}) => ({ fileName: "f", data: b64(s), ...more });
const importIt = async (s: string | Buffer, more = {}) => {
  const r = await post("/api/owner/invoices/import", file(s, more));
  return { status: r.status, body: (await r.json()) as any };
};
const check = async (s: string | Buffer, more = {}) => {
  const r = await post("/api/owner/invoices/preview", file(s, more));
  return { status: r.status, body: (await r.json()) as any };
};
const one = async <T>(sql: string) => (await db.query<T>(sql)).rows[0]!;
const bill = (n: string) => one<{ amount: number; paid: number; status: string }>(
  `select amount::float8 as amount, amount_paid::float8 as paid, status::text as status from invoices where invoice_number = '${n}'`);

describe("a Tally-style Excel file", () => {
  it("previews without saving, then saves; reminders wait for a phone number and start once it is added", async () => {
    const p = await check(TALLY);
    expect(p.status).toBe(200);
    expect(p.body.missing).toEqual([]);
    expect(p.body.preview).toMatchObject({ ready: 3, pendingTotal: 245000.5, newBills: 3, newBuyers: 2, buyersWithoutPhone: ["OM TEXTILES", "Navkar Exports"] });
    expect(p.body.preview.rejected).toHaveLength(1);
    expect((await one<{ n: number }>("select count(*)::int as n from invoices")).n).toBe(0);

    const r = await importIt(TALLY);
    expect(r.body).toMatchObject({ invoicesCreated: 3, invoicesUpdated: 0 });
    expect((await one<{ n: number }>("select count(*)::int as n from buyers")).n).toBe(2);
    expect((await importIt(TALLY)).body).toMatchObject({ invoicesCreated: 0, invoicesUpdated: 3 });

    const run = () => runRemindersFor(db, sellerId, NOW, memoryOutbox(), "https://demo.example.com");
    expect(await run()).toMatchObject({ messagesSent: 0, waitingForPhone: 2, blocked: 0 });
    expect((await post("/api/owner/buyers/OMTEXTILES/contact", { phone: "123" })).status).toBe(400);
    expect((await post("/api/owner/buyers/OMTEXTILES/contact", { phone: "098250 12345" })).status).toBe(200);
    expect(await run()).toMatchObject({ messagesSent: 1, waitingForPhone: 1 });
    // A later file without phones keeps the number.
    await importIt(TALLY);
    expect((await one<{ phone: string }>("select phone from buyers where buyer_code = 'OMTEXTILES'")).phone).toBe("+919825012345");
    expect(JSON.stringify((await db.query("select payload from audit_log")).rows)).not.toContain("9825012345");
  });
});

describe("importing", () => {
  const csv = (pending: string) => `Ref No,Party,Date,Due on,Pending Amount\nB1,Om,1-Nov-26,1-Dec-26,${pending}\n`;

  it("a pending-only file never counts a payment twice or loses one", async () => {
    await importIt(csv("1000"));
    await importIt(csv("600"));
    expect(await bill("B1")).toEqual({ amount: 1000, paid: 400, status: "part_paid" });
    await importIt(csv("600"));
    await importIt(csv("1000")); // an older export
    expect(await bill("B1")).toEqual({ amount: 1000, paid: 400, status: "part_paid" });
  });

  it("asks for what is missing and remembers the owner's choices for the same columns", async () => {
    const f = "Sr,Kapad Party,Bill,Tarikh,Rakam\n1,Om,B1,01/11/2026,500\n";
    const first = await check(f);
    expect(first.body.preview).toBeNull();
    expect(first.body.missing.length).toBeGreaterThan(0);
    expect((await importIt(f)).status).toBe(400);
    const choice = { mapping: { buyer_name: 1, invoice_number: 2, invoice_date: 3, amount: 4 }, options: { creditDays: 45, language: "hi" } };
    expect((await check(f, choice)).body.preview).toMatchObject({ ready: 1, pendingTotal: 500 });
    expect((await importIt(f, choice)).body.invoicesCreated).toBe(1);
    expect(await one("select due_date::text as d, preferred_language as l from invoices i join buyers b on b.id = i.buyer_id")).toEqual({ d: "2026-12-16", l: "hi" });
    expect((await check(f)).body).toMatchObject({ remembered: true, missing: [], mapping: choice.mapping, options: choice.options });
  });

  it("keeps a bill when its number is used again for another buyer, and reports bills not in the file", async () => {
    await importIt("Bill No,Party,Date,Due Date,Amount\n1,Om,1-Mar-26,1-Apr-26,500\n2,Om,1-Mar-26,1-Apr-26,300\n");
    const next = "Bill No,Party,Date,Due Date,Amount\n1,Navkar,1-Nov-26,1-Dec-26,900\n";
    expect((await check(next)).body.preview.openNotInFile).toEqual({ count: 1, amount: 300 });
    const r = await importIt(next);
    expect(r.body.skipped[0].reason).toContain("already used for another buyer");
    expect(await bill("1")).toMatchObject({ amount: 500 });
  });

  it("does not guess between two saved buyers with one name", async () => {
    await importIt("Party Code,Party,Bill No,Date,Due Date,Amount\nC1,Om,1,1-Nov-26,1-Dec-26,5\nC2,Om,2,1-Nov-26,1-Dec-26,5\n");
    const r = await importIt("Party,Bill No,Date,Due Date,Amount\nOm,3,1-Nov-26,1-Dec-26,5\n");
    expect(r.body.rejected[0].reason).toContain("add a buyer code column");
  });

  it("refuses files it cannot read with advice, and needs a sign-in", async () => {
    for (const [f, m] of [
      ["", /./], ["<html><table></table></html>", /save it as .xlsx/], [Buffer.from("d0cf11e0a1b11ae1", "hex"), /old .xls/],
      [Buffer.from("PK\x03\x04 broken", "latin1"), /save it as .xlsx/], ["\n\n", /empty/],
    ] as Array<[string | Buffer, RegExp]>) {
      const r = await check(f);
      expect(r.status).toBe(400);
      if (f.length) expect(r.body.message).toMatch(m);
    }
    const anon = createApp({ db, authSecret: new TextEncoder().encode("test-secret-test-secret-test-secret"), now: () => NOW, gateway: mockGateway({ publicBaseUrl: "http://test" }) });
    expect((await anon.request("/api/owner/invoices/preview", { method: "POST", body: "{}" })).status).toBe(401);
  });

  it("notices amounts marked Cr only by cell style", () => {
    const styles = (code: string) => Buffer.from(zipSync({ "xl/styles.xml": strToU8(`<styleSheet><numFmts><numFmt numFmtId="164" formatCode="${code}"/></numFmts></styleSheet>`) }));
    expect(mayHideCredits(styles("0.00&quot; Cr&quot;"))).toBe(true);
    expect(mayHideCredits(styles("0.00&quot; Dr&quot;"))).toBe(false);
    expect(mayHideCredits(TALLY)).toBe(false);
  });
});

it("previews and imports both downloadable M28 templates without duplicating bills",async()=>{
 for(const [name,total] of [["tally-receivables",52400.25],["zoho-invoices",48100.25]] as const){
 const data=readFileSync(new URL(`../../../apps/dashboard/public/samples/${name}.csv`,import.meta.url));
 const preview=await check(data);
 expect(preview.body.preview).toMatchObject({ready:2,newBills:2,pendingTotal:total,rejected:[]});
 expect((await importIt(data)).body.invoicesCreated).toBe(2);
 expect((await importIt(data)).body.invoicesCreated).toBe(0);
 }
 expect(await one("select count(*)::int n from invoices")).toEqual({n:4});
});
