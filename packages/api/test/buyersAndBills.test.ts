import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  createInvoicePaymentLink, dispatchReminders, fromPglite, ingestInvoiceCsv, memoryOutbox, migrate, mockGateway, setOwnerPin,
  simulateMockPayment, upsertSeller, verifyAuditLog, type Db,
} from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src";

// M42 and M43 on one small business, with a second one to check isolation.
const ASOF = "2026-12-24";
const NOW = new Date("2026-12-24T11:00:00+05:30");
const gateway = mockGateway({ publicBaseUrl: "http://test" });
let db: Db;
let app: ReturnType<typeof createApp>;
let mine: number;
const tokens: Record<string, string> = {};

const call = async (who: string, path: string, body?: unknown) => {
  const r = await app.request(path, {
    method: body ? "POST" : "GET",
    headers: { authorization: `Bearer ${tokens[who]}`, "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: r.status, body: (await r.json()) as any };
};
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const bill = (n: number, change = {}) => ({
  submission: uuid(n), buyerCode: "B1", number: `N/${n}`, invoiceDate: "2026-12-20", dueDate: "2027-01-10", amount: "1,25,000", ...change,
});
const count = async (sql: string, params: unknown[] = []) => Number((await db.query<{ n: number }>(`select count(*)::int as n from ${sql}`, params)).rows[0]!.n);

beforeAll(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  app = createApp({ db, authSecret: new TextEncoder().encode("x".repeat(32)), gateway, now: () => NOW });
  const head = "invoice_number,buyer_code,buyer_name,buyer_phone,buyer_language,buyer_city,invoice_date,due_date,amount,amount_paid,paid_on";
  for (const code of ["TAPI", "OTHER"]) {
    const id = await upsertSeller(db, { ...DEMO_SELLER, code, udyamNumber: `UDYAM-TEST-${code}`, gstin: undefined });
    if (code === "TAPI") mine = id;
    await setOwnerPin(db, id, "8642");
    await ingestInvoiceCsv(db, id, "x.csv", [head,
      `A1,B1,Mehta Fabrics,+919876543210,en,Surat,2026-11-20,2026-12-20,100000,0,`,
      `A2,B2,Quiet Buyer,+919876543211,en,Surat,2026-12-20,2027-02-20,50000,0,`,
      ...(code === "OTHER" ? ["Z1,ZED,Not Yours,+919876543212,en,Surat,2026-12-20,2027-02-20,50000,0,"] : []),
    ].join("\n"), ASOF);
    const r = await app.request("/api/owner/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, pin: "8642" }) });
    tokens[code] = ((await r.json()) as { token: string }).token;
  }
});
afterAll(() => db.close());

it("shows a buyer's balance, a part payment once, and history newest first", async () => {
  await dispatchReminders(db, mine, NOW, memoryOutbox(), { baseUrl: "http://test" });
  await db.query("update buyers set pay_token = coalesce(pay_token, 'token-b1-token-b1-token') where seller_id = $1 and buyer_code = 'B1'", [mine]);
  const pay = (await db.query<{ t: string; id: number }>(
    "select b.pay_token as t, i.id::int from buyers b join invoices i on i.buyer_id = b.id where b.seller_id = $1 and b.buyer_code = 'B1'", [mine])).rows[0]!;
  const link = await createInvoicePaymentLink(db, gateway, pay.t, [pay.id], NOW);
  await db.query("update invoice_payment_links set amount_paise = 4000000 where id = $1", [link.linkId]);
  await simulateMockPayment(db, gateway, link.shortUrl.split("/").pop()!, new Date(NOW.getTime() + 3600_000));

  const p = (await call("TAPI", "/api/owner/buyers/b1")).body;
  expect(p).toMatchObject({ buyer: { code: "B1", name: "Mehta Fabrics" }, outstanding: 60_000, overdue: 60_000 });
  expect(p.bills).toHaveLength(1);
  expect(p.buyer).not.toHaveProperty("id");
  const payments = p.events.filter((e: any) => e.kind === "payment");
  expect(payments).toMatchObject([{ amount: 40_000, bill: "A1", at: "2026-12-24 12:00" }]);
  expect(p.events.map((e: any) => e.at)).toEqual(p.events.map((e: any) => e.at).sort().reverse());
  expect(p.events.at(-1)).toMatchObject({ kind: "bill", bill: "A1" });
});

it("opens a buyer with no history, and refuses another business's buyer", async () => {
  const quiet = await call("TAPI", "/api/owner/buyers/B2");
  expect(quiet.status).toBe(200);
  expect(quiet.body.credit.score).toBeNull();
  expect((await call("TAPI", "/api/owner/buyers/ZED")).status).toBe(404);
  expect((await call("OTHER", "/api/owner/buyers/ZED")).status).toBe(200);
  expect((await call("OTHER", "/api/owner/buyers/B1")).body.events.some((e: any) => e.kind === "payment")).toBe(false);
});

it("saves one bill however often the form is sent", async () => {
  const [a, b] = await Promise.all([call("TAPI", "/api/owner/bills", bill(1)), call("TAPI", "/api/owner/bills", bill(1))]);
  const again = await call("TAPI", "/api/owner/bills", bill(1));
  expect([a.status, b.status, again.status]).toEqual([200, 200, 200]);
  expect(a.body).toEqual({ id: expect.any(Number), number: "N1" });
  expect(b.body).toEqual(a.body);
  expect(again.body).toEqual(a.body);
  expect(await count("invoices where seller_id = $1 and invoice_number = 'N1'", [mine])).toBe(1);
  expect(await count("invoice_reminders where invoice_id = $1 and status = 'planned'", [a.body.id])).toBeGreaterThan(0);
  // A second form with the same number is a mistake, not a retry.
  expect((await call("TAPI", "/api/owner/bills", bill(2, { number: "n-1" }))).status).toBe(409);
});

it("refuses wrong dates, amounts and buyers, and saves nothing", async () => {
  const before = await count("invoices");
  for (const [change, status] of [
    [{ dueDate: "2026-12-01" }, 409], [{ dueDate: "2027-02-30" }, 400], [{ amount: "0" }, 409], [{ amount: "-5" }, 409], [{ amount: "ten" }, 409],
    [{ received: "2,00,000" }, 409], [{ received: "1,25,000" }, 409], [{ buyerCode: "ZED" }, 404], [{ buyerCode: "NEW" }, 404], [{ number: "  " }, 400],
  ] as const) expect([change, (await call("TAPI", "/api/owner/bills", bill(3, change))).status]).toEqual([change, status]);
  expect(await count("invoices")).toBe(before);
});

it("corrects an unpaid bill once: balance, future reminders and one audit entry", async () => {
  const { id } = (await call("TAPI", "/api/owner/bills", bill(4, { received: "25,000" }))).body;
  const planned = async () => (await db.query<{ o: number; d: string }>(
    "select offset_days as o, planned_for::text as d from invoice_reminders where invoice_id = $1 and status = 'planned' and tone <> 'STATUTORY' order by 1", [id])).rows;
  const first = await planned();
  const fix = { invoiceDate: "2026-12-20", dueDate: "2027-01-20", amount: "1,50,000", reason: "Wrong total typed" };
  expect((await call("TAPI", `/api/owner/bills/${id}/correct`, fix)).body).toEqual({ changed: true });
  expect((await call("TAPI", `/api/owner/bills/${id}/correct`, fix)).body).toEqual({ changed: false });
  expect((await call("TAPI", `/api/owner/bills/${id}`)).body).toMatchObject({ amount: 150_000, received: 25_000, dueDate: "2027-01-20", locked: null });
  const moved = await planned();
  expect(moved.map((r) => r.o)).toEqual(first.map((r) => r.o));
  for (const r of moved) expect(r.d).toBe(new Date(Date.parse("2027-01-20") + r.o * 86_400_000).toISOString().slice(0, 10));
  expect(await count("audit_log where action = 'invoice.corrected' and entity_id = $1", [String(id)])).toBe(1);
  expect((await verifyAuditLog(db)).ok).toBe(true);

  const correct = (change: object) => call("TAPI", `/api/owner/bills/${id}/correct`, { ...fix, ...change });
  expect((await correct({ amount: "25,000" })).status).toBe(409); // must stay above what was received
  expect((await correct({ dueDate: "2026-12-01" })).status).toBe(409);
  expect((await correct({ reason: " " })).status).toBe(409);
  expect((await call("OTHER", `/api/owner/bills/${id}/correct`, fix)).status).toBe(404);
  expect((await call("OTHER", `/api/owner/bills/${id}`)).status).toBe(404);
});

it("stops the buyer's old payment link before changing the total", async () => {
  const { id } = (await call("TAPI", "/api/owner/bills", bill(6))).body;
  const token = (await db.query<{ t: string }>("select pay_token as t from buyers where seller_id = $1 and buyer_code = 'B1'", [mine])).rows[0]!.t;
  const old = await createInvoicePaymentLink(db, gateway, token, [id], NOW);
  const ref = old.shortUrl.split("/").pop()!;
  const status = async () => (await db.query<{ s: string }>("select status::text as s from invoice_payment_links where id = $1", [old.linkId])).rows[0]!.s;
  const fix = { invoiceDate: "2026-12-20", dueDate: "2027-01-25", amount: "1,00,000", reason: "Wrong total typed" };
  await call("TAPI", `/api/owner/bills/${id}/correct`, { ...fix, amount: "1,25,000" }); // dates only: the link is still right
  expect(await status()).toBe("created");

  const cancel = gateway.cancelLink;
  const asked: string[] = [];
  gateway.cancelLink = async (r) => { asked.push(r); throw new Error("already paid"); };
  expect((await call("TAPI", `/api/owner/bills/${id}/correct`, fix)).status).toBe(409); // not confirmed: nothing changes
  expect([asked, await status(), (await call("TAPI", `/api/owner/bills/${id}`)).body.amount]).toEqual([[ref], "created", 125_000]);
  gateway.cancelLink = cancel;

  expect((await call("TAPI", `/api/owner/bills/${id}/correct`, fix)).body).toEqual({ changed: true });
  expect(await status()).toBe("cancelled");
  await expect(simulateMockPayment(db, gateway, ref, NOW)).rejects.toThrow("cancelled");
  expect((await createInvoicePaymentLink(db, gateway, token, [id], NOW)).amountPaise).toBe(10_000_000);
});

it("refuses to change settled, disputed and promised bills", async () => {
  const { id } = (await call("TAPI", "/api/owner/bills", bill(5))).body;
  const fix = { invoiceDate: "2026-12-20", dueDate: "2027-01-20", amount: "1", reason: "Test change" };
  for (const set of ["status = 'disputed'", "status = 'promise_to_pay'", "status = 'written_off'", "status = 'paid', amount_paid = amount, paid_on = '2026-12-24'"]) {
    await db.query(`update invoices set paid_on = null, ${set} where id = $1`.replace("paid_on = null, status = 'paid'", "status = 'paid'"), [id]);
    expect((await call("TAPI", `/api/owner/bills/${id}/correct`, fix)).status).toBe(409);
    expect((await call("TAPI", `/api/owner/bills/${id}`)).body.locked).toEqual(expect.any(String));
  }
  expect((await call("TAPI", `/api/owner/bills/${id}`)).body.amount).toBe(125_000);
});
