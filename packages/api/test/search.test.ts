import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { fromPglite, ingestInvoiceCsv, migrate, mockGateway, setOwnerPin, upsertSeller, type Db } from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src";

// M40 and M41: a small dated fixture, so every total can be checked by hand.
const ASOF = "2026-12-24";
const NOW = new Date("2026-12-24T11:00:00+05:30");
let db: Db;
let app: ReturnType<typeof createApp>;
const tokens: Record<string, string> = {};

const HEAD = "invoice_number,buyer_code,buyer_name,buyer_phone,buyer_language,buyer_city,invoice_date,acceptance_date,due_date,amount,amount_paid,paid_on";
const bill = (no: string, code: string, name: string, due: string, amount: number, paid = 0, paidOn = "") =>
  `${no},${code},${name},+919876543210,en,Surat,2026-08-01,2026-08-01,${due},${amount},${paid},${paidOn}`;
const get = async (who: string, path: string) => {
  const r = await app.request(path, { headers: { authorization: `Bearer ${tokens[who]}` } });
  return { status: r.status, body: (await r.json()) as any };
};

beforeAll(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  app = createApp({ db, authSecret: new TextEncoder().encode("x".repeat(32)), gateway: mockGateway({ publicBaseUrl: "http://test" }), now: () => NOW });
  for (const [code, rows] of [
    ["TAPI", [
      bill("A-1", "B1", "Mehta Fabrics", "2026-12-10", 100_000, 40_000), // overdue, part paid: 60,000 left
      bill("A-2", "B1", "Mehta Fabrics", "2026-12-24", 20_000), // due today: not overdue
      bill("A-3", "B2", "Shah_100% Silk", "2026-12-01", 30_000), // overdue
      bill("A-4", "B2", "Shah_100% Silk", "2027-01-20", 50_000),
      bill("P-1", "B1", "Mehta Fabrics", "2026-11-24", 7_000, 7_000, "2026-11-25"), // first day of the last 30
      bill("P-2", "B1", "Mehta Fabrics", "2026-11-24", 5_000, 5_000, "2026-11-24"), // last day of the previous 30
      bill("P-3", "B1", "Mehta Fabrics", "2026-10-25", 3_000, 3_000, "2026-10-26"), // first day of the previous 30
      bill("P-4", "B1", "Mehta Fabrics", "2026-10-25", 900, 900, "2026-10-25"), // older than both
    ]],
    ["OTHER", [bill("A-1", "Z9", "Mehta Fabrics", "2026-12-10", 999), bill("P-9", "Z9", "Mehta Fabrics", "2026-12-10", 400, 400, "2026-12-20")]],
  ] as const) {
    const id = await upsertSeller(db, { ...DEMO_SELLER, code, udyamNumber: `UDYAM-TEST-${code}`, gstin: undefined });
    await setOwnerPin(db, id, "8642");
    const r = await ingestInvoiceCsv(db, id, "x.csv", [HEAD, ...rows].join("\n"), ASOF);
    expect(r.rejected).toEqual([]);
    const res = await app.request("/api/owner/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, pin: "8642" }) });
    tokens[code] = ((await res.json()) as { token: string }).token;
  }
});
afterAll(() => db.close());

it("compares receipts with the previous 30 days, and says nothing when there is no history", async () => {
  expect((await get("TAPI", "/api/owner/overview")).body.received).toMatchObject({ last30Days: 7_000, previous30Days: 8_000, payments30Days: 1 });
  expect((await get("OTHER", "/api/owner/overview")).body.received).toMatchObject({ last30Days: 400, previous30Days: null });
});

it("overdue bills match the overview figure, with a part payment taken off once", async () => {
  const o = (await get("TAPI", "/api/owner/overview")).body;
  const r = (await get("TAPI", "/api/owner/receivables?due=overdue")).body;
  expect(r.items.map((i: any) => i.invoiceNumber).sort()).toEqual(["A1", "A3"]);
  expect(r.matched).toEqual({ bills: 2, outstanding: 90_000 });
  expect(o.summary.overdue).toBe(90_000);
  expect(r.items.find((i: any) => i.invoiceNumber === "A1").outstanding).toBe(60_000);
});

it("combines filters; empty fields mean any; bad values are refused", async () => {
  const numbers = async (qs: string) => (await get("TAPI", `/api/owner/receivables?${qs}`)).body.items.map((i: any) => i.invoiceNumber).sort();
  expect(await numbers("q=&status=&due=&from=&to=&band=")).toEqual(["A1", "A2", "A3", "A4"]);
  expect(await numbers("q=mehta&due=overdue")).toEqual(["A1"]);
  expect(await numbers("status=part_paid")).toEqual(["A1"]);
  expect(await numbers("due=week")).toEqual(["A2"]);
  expect(await numbers("from=2026-12-24&to=2027-01-31&buyer=b2")).toEqual(["A4"]);
  expect(await numbers("q=_100%25")).toEqual(["A3", "A4"]); // literal, not wildcards
  expect(await numbers("q=%25%25")).toEqual([]);
  expect(await numbers("q=A-%201")).toEqual(["A1"]); // as printed on the bill
  expect(await numbers("q=--")).toEqual([]);
  for (const bad of ["band=nope", "due=never", "from=2026-13-01", "status=paid"])
    expect((await get("TAPI", `/api/owner/receivables?${bad}`)).status).toBe(400);
});

it("checks past predictions on this business's own bills only", async () => {
  const mine = (await get("TAPI", "/api/owner/prediction")).body;
  // A1 and A3 are overdue and P1 to P4 were paid. A2 is due today and A4 later, so neither has an outcome yet.
  expect(mine.recent.map((b: any) => b.number).sort()).toEqual(["A1", "A3", "P1", "P2", "P3", "P4"]);
  expect(mine).toMatchObject({ demo: false, enough: false, minBills: 10, graceDays: 3, summary: { bills: 6, late: 2 } });
  const theirs = (await get("OTHER", "/api/owner/prediction")).body;
  expect(theirs.recent.every((b: any) => ["A1", "P9"].includes(b.number))).toBe(true);
  expect(theirs.summary.bills).toBe(2);
  expect((await app.request("/api/owner/prediction")).status).toBe(401);
});

it("finds buyers and bills, paid ones too, only in the signed-in business", async () => {
  const mine = (await get("TAPI", "/api/owner/search?q=MEHTA")).body;
  expect(mine.buyers).toEqual([{ buyerCode: "B1", name: "Mehta Fabrics", city: "Surat", outstanding: 80_000 }]);
  const theirs = (await get("OTHER", "/api/owner/search?q=mehta")).body;
  expect(theirs.buyers.map((b: any) => b.buyerCode)).toEqual(["Z9"]);
  expect((await get("TAPI", "/api/owner/search?q=a-1")).body.bills).toMatchObject([{ invoiceNumber: "A1", outstanding: 60_000 }]);
  expect((await get("TAPI", "/api/owner/search?q=p-1")).body.bills).toMatchObject([{ status: "paid", outstanding: 0 }]);
  expect((await get("TAPI", "/api/owner/search?q=z9")).body).toEqual({ buyers: [], bills: [] });
  expect((await get("TAPI", "/api/owner/search?q=a")).body).toEqual({ buyers: [], bills: [] });
  expect((await app.request("/api/owner/search?q=mehta")).status).toBe(401);
});
