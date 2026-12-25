import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeEach, expect, it } from "vitest";
import {
  createInvoicePaymentLink, fromPglite, getCashView, handleGatewayWebhook, ingestInvoiceCsv, makePromise, migrate, mockGateway, refreshCollections, saveCashBalance,
  setOwnerPin, simulateMockPayment, upsertSeller, verifyAuditLog, type Db,
} from "@rinmukti/db";
import { matchDeposits, parseBankStatement } from "@rinmukti/core";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src";

// M58, on the milestone's own example: Mehta transferred ₹50,000 against a bill of ₹2,00,000.
const TODAY = "2026-12-24";
const NOW = new Date("2026-12-24T11:00:00+05:30");
let gateway = mockGateway({ publicBaseUrl: "http://test" });
let db: Db;
let app: ReturnType<typeof createApp>;
let mine: number;
const tokens: Record<string, string> = {};
const HEAD = "invoice_number,buyer_code,buyer_name,buyer_phone,buyer_language,buyer_city,invoice_date,due_date,amount,amount_paid,paid_on";
const BOOKS = [HEAD,
  "TAPI/101,B1,Mehta Fabrics,+919876543210,en,Surat,2026-11-20,2026-12-10,200000,0,",
  "TAPI/102,B2,Om Textiles,+919876543211,en,Surat,2026-11-25,2026-12-20,40000,0,",
  "TAPI/103,B2,Om Textiles,+919876543211,en,Surat,2026-12-01,2026-12-30,60000,0,",
  "TAPI/104,B3,Shri Om Textiles,+919876543212,en,Surat,2026-12-01,2027-01-05,75000,0,",
  "TAPI/105,B4,Quiet Buyer,+919876543213,en,Surat,2026-12-01,2027-01-05,30000,10000,",
].join("\n");

const call = async (who: string, path: string, body?: unknown) => {
  const r = await app.request(`/api/owner${path}`, {
    method: body ? "POST" : "GET", headers: { authorization: `Bearer ${tokens[who]}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: r.status, body: (await r.json()) as any };
};
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const bill = async (number: string, seller = mine) => (await db.query<{ id: number; paid: number; status: string; paid_on: string | null }>(
  "select id::int, amount_paid::float8 as paid, status::text, paid_on::text from invoices where seller_id = $1 and invoice_number = $2", [seller, number])).rows[0]!;
const receipts = async () => (await db.query<{ n: number }>("select count(*)::int as n from invoice_payments")).rows[0]!.n;
const cash = (change = {}) => ({ submission: uuid(), method: "cash", amount: "50,000", paidOn: "2026-12-23", received: true, ...change });
const statement = (...rows: string[]) => {
  const csv = ["TAPI TEXTILES,,,,,", "Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance", ...rows].join("\n");
  return { fileName: "hdfc.csv", data: Buffer.from(csv).toString("base64") };
};
const MEHTA = '22/12/26,"NEFT CR-ICIC0001-MEHTA FABRICS PVT LTD-INV TAPI/101",N356260001,22/12/26,,"50,000.00","1,00,000.00"';
const confirm = (file: object, lines: any[]) => call("TAPI", "/payments/statement", { ...file, lines: lines.map((l) => ({ key: l.key, allocations: l.allocations })) });
const token = async (id: number) => (await db.query<{ t: string }>(
  "update buyers set pay_token = coalesce(pay_token, 'token-' || id || '-token-token') where id = (select buyer_id from invoices where id = $1) returning pay_token as t", [id])).rows[0]!.t;

beforeEach(async () => {
  await db?.close();
  gateway = mockGateway({ publicBaseUrl: "http://test" });
  db = fromPglite(new PGlite());
  await migrate(db);
  app = createApp({ db, authSecret: new TextEncoder().encode("x".repeat(32)), gateway, now: () => NOW });
  for (const code of ["TAPI", "OTHER"]) {
    const id = await upsertSeller(db, { ...DEMO_SELLER, code, udyamNumber: `UDYAM-TEST-${code}`, gstin: undefined });
    if (code === "TAPI") mine = id;
    await setOwnerPin(db, id, "8642");
    await ingestInvoiceCsv(db, id, "x.csv", BOOKS, TODAY);
    const r = await app.request("/api/owner/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, pin: "8642" }) });
    tokens[code] = ((await r.json()) as { token: string }).token;
  }
});
afterAll(() => db.close());

it("takes ₹50,000 off a ₹2,00,000 bill everywhere at once, and only when the business has the money", async () => {
  const { id } = await bill("TAPI101");
  await saveCashBalance(db, mine, 10_000, "2026-12-22", "test", NOW);
  const before = (await getCashView(db, mine, TODAY)).forecast!;
  const claim = await call("TAPI", `/bills/${id}/payments`, cash({ received: undefined }));
  expect(claim.status).toBe(400);
  expect(await bill("TAPI101")).toMatchObject({ paid: 0, status: "open" });

  const form = cash();
  const [a, b] = await Promise.all([call("TAPI", `/bills/${id}/payments`, form), call("TAPI", `/bills/${id}/payments`, form)]);
  expect(a.body.id).toBe(b.body.id); // a double click is one payment
  expect(await receipts()).toBe(1);

  const page = (await call("TAPI", `/bills/${id}`)).body;
  expect(page).toMatchObject({ amount: 200_000, received: 50_000, status: "part_paid" });
  expect(page.payments).toMatchObject([{ amount: 50_000, source: "cash", by: "Owner", undone: null }]);
  expect((await call("TAPI", "/receivables")).body.items.find((i: any) => i.invoiceNumber === "TAPI101").outstanding).toBe(150_000);
  expect((await call("TAPI", "/buyers/B1")).body.outstanding).toBe(150_000);
  const after = (await getCashView(db, mine, TODAY)).forecast!;
  expect(JSON.stringify(after)).not.toBe(JSON.stringify(before));
  await call("TAPI", "/reminders/run", { now: true });
  const message = (await db.query<{ body: string }>("select m.body from reminder_messages m where $1 = any(m.invoice_ids)", [id])).rows[0]!.body;
  expect(message).toContain("1,50,000");
  expect(message).not.toContain("2,00,000");
  expect((await call("TAPI", `/bills/${id}/payments`, cash({ amount: "1,60,000" }))).body.message).toContain("₹1,50,000 left to pay");
  expect((await call("TAPI", `/bills/${id}/payments`, cash({ paidOn: "2026-12-25" }))).status).toBe(409);
  expect((await call("TAPI", `/bills/${id}/payments`, cash({ method: "bank" }))).body.message).toContain("UTR");
});

it("asks before the same money is counted twice", async () => {
  const { id } = await bill("TAPI101");
  await call("TAPI", `/bills/${id}/payments`, cash());
  expect((await call("TAPI", `/bills/${id}/payments`, cash())).body.question).toContain("already has a payment of ₹50,000 dated 23-12-2026");
  expect(await receipts()).toBe(1);
  expect((await call("TAPI", `/bills/${id}/payments`, cash({ separate: true }))).body.id).toBeGreaterThan(0);
  expect((await bill("TAPI101")).paid).toBe(100_000);
  // The books say ₹10,000 came in, with no date.
  const undated = await bill("TAPI105");
  expect((await call("TAPI", `/bills/${undated.id}/payments`, cash({ amount: "10,000" }))).body.question).toContain("books already show ₹10,000");
});

it("matches a statement line, records it once, and never again from the same or a longer file", async () => {
  const file = statement(MEHTA, '23/12/26,ATM WDL,,23/12/26,"5,000.00",,"95,000.00"');
  const p = (await call("TAPI", "/payments/statement/preview", file)).body;
  expect(p).toMatchObject({ withdrawals: 1, problems: [] });
  expect(p.lines).toMatchObject([{ state: "sure", date: "2026-12-22", paise: 5_000_000, allocations: [{ paise: 5_000_000 }] }]);
  expect(await receipts()).toBe(0);
  expect((await confirm(file, p.lines)).body).toMatchObject({ recorded: 1, paise: 5_000_000, failed: [] });
  expect((await bill("TAPI101")).paid).toBe(50_000);

  expect((await confirm(file, p.lines)).body).toMatchObject({ recorded: 0, already: 1 });
  const longer = statement('21/12/26,NEFT CR-SOMEONE ELSE,N1111,21/12/26,,"1,234.00",', MEHTA);
  expect((await call("TAPI", "/payments/statement/preview", longer)).body.lines.map((l: any) => l.state)).toEqual(["check", "done"]);
  expect(await receipts()).toBe(1);

  // Typed on the bill page first, with the same UTR.
  const { id } = await bill("TAPI104");
  await call("TAPI", `/bills/${id}/payments`, cash({ method: "bank", amount: "75,000", reference: "N-356-260002" }));
  const typed = statement('23/12/26,NEFT CR-SHRI OM TEXTILES,N356260002,23/12/26,,"75,000.00",');
  expect((await call("TAPI", "/payments/statement/preview", typed)).body.lines[0].state).toBe("done");
  // The books file that shows the same money changes nothing.
  await ingestInvoiceCsv(db, mine, "y.csv", BOOKS.replace("200000,0,", "200000,50000,"), TODAY);
  expect((await bill("TAPI101")).paid).toBe(50_000);
});

it("does not record a gateway payment again, in a replayed event or in the bank statement", async () => {
  const { id } = await bill("TAPI102");
  const link = await createInvoicePaymentLink(db, gateway, await token(id), [id], NOW);
  const paid = await simulateMockPayment(db, gateway, link.shortUrl.split("/").pop()!, NOW);
  expect((await handleGatewayWebhook(db, gateway, paid.rawBody, { ...paid.headers, eventId: "evt_other" })).outcome).toBe("duplicate_payment");
  const ref = JSON.parse(paid.rawBody).payload.payment.entity.id;
  const p = (await call("TAPI", "/payments/statement/preview", statement(
    `24/12/26,UPI ${ref} OM TEXTILES,,24/12/26,,"40,000.00",`, '24/12/26,RAZORPAY SOFTWARE PVT LTD PAYOUT,X99887,24/12/26,,"39,060.00",', '24/12/26,NEFT OM TEXTILES TAPI/103,X99888,24/12/26,,"40,000.00",',
  ))).body;
  expect(p.lines.map((l: any) => [l.state, l.allocations.length])).toEqual([["done", 0], ["check", 0], ["check", 1]]);
  expect(p.lines[1].reason).toContain("payout");
  expect(p.lines[2].reason).toContain("same money");
  expect((await confirm(statement(`24/12/26,UPI ${ref} OM TEXTILES,,24/12/26,,"40,000.00",`), [{ key: p.lines[0].key, allocations: [{ invoiceId: (await bill("TAPI103")).id, paise: 4_000_000 }] }])).body.already).toBe(1);
  expect(await receipts()).toBe(1);
});

it("leaves unclear, split and excess payments to a person", async () => {
  const file = statement(
    '22/12/26,NEFT OM TEXTILES,R10001,22/12/26,,"1,00,000.00",', // all they owe, on two bills
    '22/12/26,CASH DEPOSIT,R10002,22/12/26,,"75,000.00",', // only the amount fits
    '22/12/26,NEFT MEHTA FABRICS TAPI-101,R10003,22/12/26,,"2,10,000.00",', // more than owed
    '22/12/26,NEFT MEHTA FABRICS TAPI/104,R10004,22/12/26,,"1,000.00",', // name and bill disagree
    '22/12/26,NEFT SOMEBODY,R10005,22/12/26,,"999.00",',
  );
  const { lines } = (await call("TAPI", "/payments/statement/preview", file)).body;
  expect(lines.every((l: any) => l.state === "check")).toBe(true);
  expect(lines.map((l: any) => l.allocations.length)).toEqual([2, 1, 1, 0, 0]);
  expect(lines[2].reason).toContain("₹10,000 more than");
  // A person agrees with the first and third; one line that cannot be saved does not stop the others.
  const wrong = { key: lines[4].key, allocations: [{ invoiceId: (await bill("TAPI104")).id, paise: 100_000 }] };
  const r = (await confirm(file, [lines[0], wrong, lines[2]])).body;
  expect(r).toMatchObject({ recorded: 2, failed: [{ key: lines[4].key }] });
  expect((await bill("TAPI102")).status).toBe("paid");
  expect((await bill("TAPI103"))).toMatchObject({ status: "paid", paid_on: "2026-12-22" });
  expect((await call("TAPI", `/bills/${(await bill("TAPI101")).id}`)).body.payments).toMatchObject([{ amount: 200_000, unallocated: 10_000 }]);
  const mixed = { key: lines[1].key, allocations: [{ invoiceId: (await bill("TAPI104")).id, paise: 100 }, { invoiceId: (await bill("TAPI105")).id, paise: 100 }] };
  expect((await confirm(file, [mixed])).body.failed[0].message).toContain("same buyer");
});

it("settles in full, stops all outreach, and puts everything back when undone", async () => {
  const { id } = await bill("TAPI102");
  await makePromise(db, await token(id), [id], "2026-12-26", NOW);
  const planned = async () => (await db.query<{ n: number }>("select count(*)::int as n from invoice_reminders where invoice_id = $1 and status = 'planned'", [id])).rows[0]!.n;
  await db.query("update invoices set due_date = '2026-12-28' where id = $1", [id]);
  await refreshCollections(db, mine, TODAY, NOW);
  const reminders = await planned();
  expect(reminders).toBeGreaterThan(0);
  const { body } = await call("TAPI", `/bills/${id}/payments`, cash({ amount: "40,000" }));
  expect(await bill("TAPI102")).toMatchObject({ status: "paid", paid_on: "2026-12-23" });
  expect(await planned()).toBe(0);
  const promise = async () => (await db.query<{ s: string }>("select status as s from invoice_promises where invoice_id = $1", [id])).rows[0]!.s;
  expect(await promise()).toBe("kept");

  expect((await call("TAPI", `/payments/${body.id}/undo`, { reason: " " })).status).toBe(409);
  expect((await call("OTHER", `/payments/${body.id}/undo`, { reason: "not mine" })).status).toBe(404);
  expect((await call("TAPI", `/payments/${body.id}/undo`, { reason: "Cheque bounced" })).status).toBe(200);
  expect(await bill("TAPI102")).toMatchObject({ status: "promise_to_pay", paid: 0, paid_on: null });
  expect(await promise()).toBe("active");
  expect(await planned()).toBe(reminders);
  expect((await call("TAPI", `/bills/${id}`)).body.payments).toMatchObject([{ amount: 40_000, source: "cash", undone: { by: "Owner", reason: "Cheque bounced" } }]);
  expect((await call("TAPI", `/payments/${body.id}/undo`, { reason: "again" })).status).toBe(409);
  const log = (await db.query<{ action: string }>("select action from audit_log where entity_type = 'offline_payment' order by seq")).rows.map((r) => r.action);
  expect(log).toEqual(["offline_payment.recorded", "offline_payment.undone"]);
  expect((await verifyAuditLog(db)).ok).toBe(true);
});

it("counts a promise as kept when the statement arrives after the date, and lets an undone line be matched again", async () => {
  const { id } = await bill("TAPI102");
  await makePromise(db, await token(id), [id], "2026-12-22", new Date("2026-12-21T10:00:00+05:30"));
  await refreshCollections(db, mine, TODAY, NOW);
  const promise = async () => (await db.query<{ s: string }>("select status as s from invoice_promises where invoice_id = $1", [id])).rows[0]!.s;
  expect(await promise()).toBe("broken");
  const file = statement('22/12/26,NEFT OM TEXTILES TAPI/102,R20001,22/12/26,,"40,000.00",');
  const { lines } = (await call("TAPI", "/payments/statement/preview", file)).body;
  await confirm(file, lines);
  expect(await promise()).toBe("kept");
  const [p] = (await call("TAPI", `/bills/${id}`)).body.payments;
  await call("TAPI", `/payments/${p.receiptId}/undo`, { reason: "Wrong bill" });
  expect(await promise()).toBe("broken");
  const again = (await call("TAPI", "/payments/statement/preview", file)).body.lines[0];
  expect(again).toMatchObject({ state: "check", reason: "This payment was undone before: Wrong bill" });
  expect((await confirm(file, [again])).body.recorded).toBe(1);
  // After an undo, a books file that shows the bill paid covers the whole amount.
  const back = (await call("TAPI", `/bills/${id}`)).body.payments.find((x: any) => !x.undone);
  await call("TAPI", `/payments/${back.receiptId}/undo`, { reason: "Again" });
  await ingestInvoiceCsv(db, mine, "z.csv", BOOKS.replace("2026-12-20,40000,0,", "2026-12-20,40000,40000,2026-12-22"), TODAY);
  expect((await call("TAPI", `/bills/${id}`)).body.payments.filter((x: any) => !x.undone)).toMatchObject([{ amount: 40_000, source: "books_import" }]);
});

it("handles a payment link that is already open", async () => {
  const { id } = await bill("TAPI102");
  const link = await createInvoicePaymentLink(db, gateway, await token(id), [id], NOW);
  const ref = link.shortUrl.split("/").pop()!;
  gateway.cancelLink = async () => { throw new Error("paid a moment ago"); };
  const stuck = await call("TAPI", `/bills/${id}/payments`, cash({ amount: "10,000" }));
  expect(stuck.body.message).toContain("could not be stopped");
  expect((await bill("TAPI102")).paid).toBe(0);
  gateway.cancelLink = async () => {};
  expect((await call("TAPI", `/bills/${id}/payments`, cash({ amount: "10,000" }))).status).toBe(200);
  await expect(simulateMockPayment(db, gateway, ref, NOW)).rejects.toThrow("cancelled");
  // A new link charges the new balance. Paying it and typing cash at the same moment never takes more than is owed.
  const next = await createInvoicePaymentLink(db, gateway, await token(id), [id], NOW);
  expect(next.amountPaise).toBe(3_000_000);
  await Promise.allSettled([simulateMockPayment(db, gateway, next.shortUrl.split("/").pop()!, NOW), call("TAPI", `/bills/${id}/payments`, cash({ amount: "30,000" }))]);
  expect(await bill("TAPI102")).toMatchObject({ status: "paid", paid: 40_000 });
  expect(await receipts()).toBe(2);
});

it("keeps one business out of another's bills", async () => {
  const theirs = await bill("TAPI101", mine + 1);
  expect((await call("TAPI", `/bills/${theirs.id}/payments`, cash())).status).toBe(404);
  const file = statement(MEHTA);
  const { lines } = (await call("TAPI", "/payments/statement/preview", file)).body;
  expect((await confirm(file, [{ key: lines[0].key, allocations: [{ invoiceId: theirs.id, paise: 100 }] }])).body).toMatchObject({ recorded: 0, failed: [{ message: "No such bill" }] });
  await confirm(file, lines);
  expect((await call("OTHER", "/payments/statement/preview", file)).body.lines[0].state).toBe("sure"); // their own bill, still open
  expect((await call("TAPI", "/payments/statement/preview", { fileName: "x.csv", data: Buffer.from("a,b\n1,2").toString("base64") })).body.message).toContain("bank statement");
});

it("reads the ways Indian banks lay out a statement", () => {
  const read = (...rows: string[]) => parseBankStatement(rows.map((r) => r.split("|")), TODAY)!;
  const sbi = read("Account Name|Tapi", "Txn Date|Value Date|Description|Ref No./Cheque No.|Debit|Credit|Balance", "1 Dec 2026|1 Dec 2026|BY TRANSFER|000000|  | 50,000.00 |1", "2 Dec 2026|2 Dec 2026|TO X||10.00||1", "Total|||||50,000.00|");
  expect(sbi).toMatchObject({ withdrawals: 1, lines: [{ date: "2026-12-01", paise: 5_000_000, reference: null, rowNumber: 3 }] });
  const icici = read("S No.|Value Date|Transaction Date|Cheque Number|Transaction Remarks|Withdrawal Amount (INR )|Deposit Amount (INR )|Balance (INR )", "1|01/12/2026|02/12/2026|-|UPI/MEHTA|0.00|250.5|1");
  expect(icici.lines).toMatchObject([{ date: "2026-12-02", paise: 25_050 }]);
  const kotak = read("Transaction Date|Description|Chq / Ref No.|Amount|Dr / Cr|Balance", "01-12-2026|A|UTR123|100.00|CR|1", "01-12-2026|A|UTR123|100.00|CR|1", "01-12-2026|B|UTR124|100.00|DR|1", "01-12-2026|C|UTR125|100.00||1", "01-12-2026|D|1|-5|CR|1");
  expect(kotak).toMatchObject({ withdrawals: 1, lines: [{ repeat: 0 }, { repeat: 1 }], problems: [{ rowNumber: 5 }, { rowNumber: 6 }] });
  expect(parseBankStatement([["Name", "Amount"], ["a", "1"]], TODAY)).toBeNull();

  const b = (id: number, number: string, buyerName: string, owedPaise = 100) => ({ id, number, buyerCode: buyerName, buyerName, owedPaise, invoiceDate: "2026-11-01", dueDate: "2026-12-01", undatedPaise: 0 });
  const line = (details: string, paise = 100) => ({ rowNumber: 1, date: "2026-12-01", paise, details, reference: null, repeat: 0 });
  const bills = [b(1, "123", "Asha Mills"), b(2, "GST1", "Ravi Stores"), b(3, "GST12", "Kiran Traders", 700)];
  const got = (d: string, paise?: number) => { const s = matchDeposits([line(d, paise)], bills, [])[0]!; return [s.level, s.allocations.map((a) => a.invoiceId)]; };
  expect(got("NEFT 123 X", 55)).toEqual(["check", []]); // a bare number is not a bill
  expect(got("NEFT INV 123", 55)).toEqual(["sure", [1]]);
  expect(got("NEFT GST-12", 55)).toEqual(["sure", [3]]); // not GST1
  // Two deposits of one amount do not both land on one bill.
  expect(matchDeposits([line("ASHA MILLS"), line("ASHA MILLS")], bills, []).map((s) => s.allocations.length)).toEqual([1, 0]);
});
