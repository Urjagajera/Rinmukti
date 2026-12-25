import { PGlite } from "@electric-sql/pglite";
import Papa from "papaparse";
import PDFDocument from "pdfkit";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import {
  createInvoicePaymentLink, fromPglite, getOwnerOverview, ingestInvoiceCsv, migrate, mockGateway, setOwnerPin, simulateMockPayment, upsertSeller, type Db,
} from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src";

// M60: one synthetic ledger, checked on the screen, in the PDF and in the CSV.
const TODAY = "2026-12-24";
let clock = new Date("2026-12-24T11:00:00+05:30");
const gateway = mockGateway({ publicBaseUrl: "http://test" });
let db: Db;
let app: ReturnType<typeof createApp>;
let mine: number;
const tokens: Record<string, string> = {};
const send = (who: string, path: string, body?: unknown) => app.request(`/api/owner${path}`, {
  method: body ? "POST" : "GET", headers: { authorization: `Bearer ${tokens[who]}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}),
});
const call = async (who: string, path: string, body?: unknown) => { const r = await send(who, path, body); return { status: r.status, body: (await r.json()) as any }; };
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const billId = async (number: string) => (await db.query<{ id: number }>("select id::int from invoices where seller_id = $1 and invoice_number = $2", [mine, number])).rows[0]!.id;
const statement = async (code: string, from: string, to: string, who = "TAPI") => (await call(who, `/buyers/${code}/statement?from=${from}&to=${to}`)).body.statement;
const lines = (s: any) => s.entries.map((e: any) => [e.on, e.kind === "bill" ? e.bills[0].number : e.how, e.billedPaise, e.receivedPaise, e.balancePaise]);
const csv = async (path: string) => {
  const r = await send("TAPI", path);
  const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(await r.arrayBuffer());
  return { r, text, rows: Papa.parse<Record<string, string>>(text.replace(/^\ufeff/, ""), { header: true }).data };
};

beforeAll(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  app = createApp({ db, authSecret: new TextEncoder().encode("x".repeat(32)), gateway, now: () => clock });
  const head = "invoice_number,buyer_code,buyer_name,buyer_phone,buyer_language,buyer_city,invoice_date,due_date,amount,amount_paid,paid_on";
  for (const code of ["TAPI", "OTHER"]) {
    const id = await upsertSeller(db, { ...DEMO_SELLER, code, udyamNumber: code === "TAPI" ? "UDYAM-DEMO-TAPI" : "UDYAM-GJ-22-0000001", gstin: undefined });
    if (code === "TAPI") mine = id;
    await setOwnerPin(db, id, "8642");
    await ingestInvoiceCsv(db, id, "x.csv", [head, ...(code === "TAPI" ? [
      "OLD,B1,महेता ટેક્સ Fabrics,+919876543210,hi,Surat,2026-10-05,2026-10-20,1000.10,1000.10,2026-11-30",
      "A1,B1,महेता ટેક્સ Fabrics,+919876543210,hi,Surat,2026-11-30,2026-12-20,700.35,0,",
      "A2,B1,महेता ટેક્સ Fabrics,+919876543210,hi,Surat,2026-12-01,2026-12-30,0.20,0,",
      "A3,B1,महेता ટેક્સ Fabrics,+919876543210,hi,Surat,2026-12-24,2027-01-30,500,0,",
      "LATER,B1,महेता ટેક્સ Fabrics,+919876543210,hi,Surat,2026-12-28,2027-01-30,90,0,",
      "PART,B2,=Formula Traders,+919876543211,en,Surat,2026-11-10,2026-12-10,300,120.50,",
      "GONE,B2,=Formula Traders,+919876543211,en,Surat,2026-11-12,2026-12-12,40,0,",
    ] : ["Z1,ZED,Not Yours,+919876543212,en,Surat,2026-12-20,2027-02-20,50000,0,"])].join("\n"), TODAY);
    tokens[code] = (await call("", "/login", { code, pin: "8642" })).body.token;
  }
  await db.query("update invoices set status = 'written_off' where seller_id = $1 and invoice_number = 'GONE'", [mine]);
  // Paid online at 00:10 on 1 December in India, which is still 30 November in UTC.
  clock = new Date("2026-12-01T00:10:00+05:30");
  await db.query("update buyers set pay_token = 'statement-buyer-1' where seller_id = $1 and buyer_code = 'B1'", [mine]);
  const link = await createInvoicePaymentLink(db, gateway, "statement-buyer-1", [await billId("A1")], clock);
  await db.query("update invoice_payment_links set amount_paise = 71040 where id = $1", [link.linkId]); // 10.05 more than the bill
  await simulateMockPayment(db, gateway, link.shortUrl.split("/").pop()!, clock);
  clock = new Date("2026-12-24T11:00:00+05:30");
  const pay = async (n: number, amount: string, reference: string) =>
    (await call("TAPI", `/bills/${await billId("A3")}/payments`, { submission: uuid(n), method: "bank", amount, paidOn: TODAY, reference, received: true, separate: true })).body;
  await pay(1, "200", "UTR0000000001");
  const wrong = await pay(2, "100", "UTR0000000002");
  expect((await call("TAPI", `/payments/${wrong.id}/undo`, { reason: "typed twice, internal remark" })).status).toBe(200);
}, 60_000);
afterAll(() => db.close());

it("adds up from opening to closing, with a part payment, an undone one and money left over", async () => {
  const s = await statement("B1", "2026-12-01", TODAY);
  expect(lines(s)).toEqual([
    ["2026-12-01", "A2", 20, 0, 70055],
    ["2026-12-01", "simulated", 0, 71040, -985],
    ["2026-12-24", "A3", 50000, 0, 49015],
    ["2026-12-24", "bank", 0, 20000, 29015],
  ]);
  expect(s).toMatchObject({ openingPaise: 70035, billedPaise: 50020, receivedPaise: 91040, closingPaise: 29015, owedPaise: 30020, advancePaise: 1005, overduePaise: 0 });
  expect(s.openingPaise + s.billedPaise - s.receivedPaise).toBe(s.closingPaise);
  expect(s.owedPaise - s.advancePaise).toBe(s.closingPaise);
  expect(s.entries[1]).toMatchObject({ unusedPaise: 1005, reference: expect.stringMatching(/^TAPI-/), bills: [{ number: "A1", paise: 70035 }] });
  expect(s.notes).toMatchObject({ laterBills: 1, laterPaise: 9000, undone: [{ paise: 10000, on: TODAY, reason: "typed twice, internal remark" }] });
});

it("cuts off at midnight in India, and one period ends where the next begins", async () => {
  const november = await statement("B1", "2026-11-01", "2026-11-30");
  expect(lines(november)).toEqual([["2026-11-30", "A1", 70035, 0, 170045], ["2026-11-30", "books", 0, 100010, 70035]]);
  expect(november.unpaid).toMatchObject([{ number: "A1", owedPaise: 70035, overdue: false, expectedOn: null }]);
  expect(november.closingPaise).toBe((await statement("B1", "2026-12-01", TODAY)).openingPaise);
  // Money for a bill that comes after the last date is an advance on that date.
  const quiet = await statement("B1", "2026-12-05", "2026-12-10");
  expect(quiet).toMatchObject({ openingPaise: -985, billedPaise: 0, receivedPaise: 0, closingPaise: -985, entries: [] });
});

it("agrees with Overview for today", async () => {
  const { body } = await call("TAPI", `/statements?from=2026-04-01&to=${TODAY}`);
  expect(body.demo).toBe(true);
  const sum = (key: string) => body.buyers.reduce((n: number, b: any) => n + b[key], 0);
  const later = body.buyers.reduce((n: number, b: any) => n + b.notes.laterPaise, 0);
  const { summary } = await getOwnerOverview(db, mine, TODAY);
  expect(sum("owedPaise") + later).toBe(Math.round(summary.outstanding * 100));
  expect(sum("overduePaise")).toBe(Math.round(summary.overdue * 100));
  // Money with no date counts on the bill's date and is pointed out. A written-off bill is left out and pointed out.
  expect(body.buyers.find((b: any) => b.buyer.code === "B2")).toMatchObject({ undatedPaise: 12050, closingPaise: 17950, notes: { writtenOffBills: 1, writtenOffPaise: 4000 } });
});

it("gives the accountant the same figures in a file that is safe to open", async () => {
  const { r, text, rows } = await csv(`/statements/csv?from=2026-12-01&to=${TODAY}`);
  expect(r.headers.get("content-disposition")).toBe(`attachment; filename="statement-all-buyers-2026-12-01-to-${TODAY}.csv"`);
  expect(text.startsWith("\ufeffBuyer code,")).toBe(true);
  const b1 = rows.filter((x) => x["Buyer code"] === "B1");
  expect(b1.map((x) => [x.Type, x["Billed (INR)"], x["Received (INR)"], x["Balance (INR)"]])).toEqual([
    ["Opening balance", "", "", "700.35"], ["Bill", "0.2", "", "700.55"], ["Payment", "", "710.4", "-9.85"], ["Bill", "500", "", "490.15"], ["Payment", "", "200", "290.15"],
    ["Undone payment", "", "", ""], ["Closing balance", "", "", "290.15"],
  ]);
  expect(b1[0]!["Buyer name"]).toBe("महेता ટેક્સ Fabrics");
  expect(rows.every((x) => x.Note!.startsWith("Demo data"))).toBe(true);
  expect(rows.find((x) => x["Buyer code"] === "B2")!["Buyer name"]).toBe("'=Formula Traders");
  await db.query("update buyers set name = $2 where seller_id = $1 and buyer_code = 'B2'", [mine, "\n =1+1\nx"]);
  expect((await csv(`/buyers/B2/statement/csv?from=2026-12-01&to=${TODAY}`)).rows[0]!["Buyer name"]!.startsWith("'")).toBe(true);
  await db.query("update buyers set name = '=Formula Traders' where seller_id = $1 and buyer_code = 'B2'", [mine]);
});

it("gives the buyer a PDF with their figures and nothing internal", async () => {
  const written: string[] = [];
  const text = PDFDocument.prototype.text;
  const spy = vi.spyOn(PDFDocument.prototype, "text").mockImplementation(function (this: any, ...a: any[]) { written.push(String(a[0])); return (text as any).apply(this, a); });
  const pdf = async (code: string) => {
    written.length = 0;
    const r = await send("TAPI", `/buyers/${code}/statement/pdf?from=2026-04-01&to=${TODAY}`);
    const raw = Buffer.from(await r.arrayBuffer());
    expect([r.status, r.headers.get("content-type"), raw.toString("latin1", 0, 5)]).toEqual([200, "application/pdf", "%PDF-"]);
    return { all: written.join(" "), pages: raw.toString("latin1").match(/\/Type \/Page\b/g)!.length };
  };
  const one = await pdf("B1");
  for (const shown of ["DEMO DATA", "महेता", "ટેક્સ", "Simulated online payment, no real money", "290.15", "300.20", "10.05", "UTR0000000001"]) expect(one.all).toContain(shown);
  for (const hidden of ["internal remark", "Formula", "LATER", "UTR0000000002", "undone", "stimate", "risk", "score"]) expect(one.all).not.toContain(hidden);
  expect(one.pages).toBe(1);
  expect((await pdf("B2")).all).not.toContain("GONE");

  const head = "invoice_number,buyer_code,buyer_name,buyer_phone,buyer_language,buyer_city,invoice_date,due_date,amount,amount_paid,paid_on";
  const other = await upsertSeller(db, { ...DEMO_SELLER, code: "LONG", udyamNumber: "UDYAM-GJ-22-0000002", gstin: undefined });
  await setOwnerPin(db, other, "8642");
  await ingestInvoiceCsv(db, other, "y.csv", [head, ...Array.from({ length: 120 }, (_, i) => `L${i},B1,Long,+919876543214,en,Surat,2026-10-05,2026-10-20,10,0,`)].join("\n"), TODAY);
  const mineToken = tokens.TAPI!;
  tokens.TAPI = (await call("", "/login", { code: "LONG", pin: "8642" })).body.token;
  const long = await pdf("B1");
  tokens.TAPI = mineToken;
  spy.mockRestore();
  expect(long.pages).toBeGreaterThan(4);
  for (let i = 0; i < 120; i++) expect(long.all).toContain(`Bill L${i},`);
  expect(long.all).toContain("1,200.00");
  expect(long.all).not.toContain("DEMO");
});

it("refuses wrong dates, other businesses and buyers it does not know", async () => {
  expect((await call("TAPI", "/buyers/B1/statement?from=2026-12-02&to=2026-12-01")).status).toBe(409);
  expect((await call("TAPI", "/buyers/B1/statement?from=2026-12-02&to=2026-12-25")).status).toBe(409);
  expect((await call("TAPI", "/buyers/B1/statement?from=2026-02-30&to=2026-12-01")).status).toBe(400);
  for (const kind of ["", "/pdf", "/csv"]) expect((await send("TAPI", `/buyers/ZED/statement${kind}?from=2026-12-01&to=${TODAY}`)).status).toBe(404);
  expect((await csv(`/statements/csv?from=2026-04-01&to=${TODAY}`)).text).not.toContain("Not Yours");
  expect((await send("", `/statements/csv?from=2026-04-01&to=${TODAY}`)).status).toBe(401);
});
