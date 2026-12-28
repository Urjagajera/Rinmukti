import { PGlite } from "@electric-sql/pglite";
import { beforeEach, afterEach, it, expect } from "vitest";
import {
  fromPglite,
  migrate,
  upsertSeller,
  setOwnerPin,
  ingestInvoiceCsv,
  mockGateway,
  verifyAuditLog,
  type Db,
  dispatchReminders,
  memoryOutbox,
  getOwnerTasks,
  getOwnerOverview,
  proposePlan,
  reviewPlan,
  scheduleVoice,
  makePromise,
} from "@rinmukti/db";
import { DEMO_SELLER, generateInvoices, invoicesToCsv } from "@rinmukti/seed";
import { createApp } from "../src";

const day = "2026-12-17",
  now = new Date(day + "T11:00:00+05:30");
let db: Db,
  seller: number,
  buyer: number,
  invoice: number,
  other: number,
  app: ReturnType<typeof createApp>,
  auth: string,
  foreign: string;
const token = "m23-demo-buyer",
  url = "/b/" + token;
const post = (path: string, body: object, owner = auth) =>
  app.request("/api/owner/" + path, {
    method: "POST",
    headers: { authorization: owner, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const get = (path: string, owner = auth) => app.request("/api/owner/" + path, { headers: { authorization: owner } });
const send = (path: string, fields: Record<string, string>) =>
  app.request(url + path, { method: "POST", body: new URLSearchParams(fields) });
const report = (id = invoice) =>
  send("/dispute", {
    invoice: String(id),
    reason: "Goods not received",
    details: "Missing box <script>alert(1)</script>",
  });
const page = async () => (await app.request(url)).text();
const login = async (code: string) =>
  "Bearer " + ((await (await post("login", { code, pin: "2468" }, "")).json()) as { token: string }).token;
const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0]!;
const ticket = async () => Number((await one("select id from invoice_disputes where invoice_id=$1", [invoice])).id);
const state = async () => (await one("select status from invoices where id=$1", [invoice])).status;
const review = async (resolve: boolean, owner = auth) =>
  post("disputes/" + (await ticket()) + "/review", { resolve, response: "Delivery checked <private>" }, owner);

beforeEach(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  seller = await upsertSeller(db, DEMO_SELLER);
  const second = await upsertSeller(db, {
    ...DEMO_SELLER,
    code: "OTHER",
    udyamNumber: "UDYAM-DEMO-0000002",
    gstin: undefined,
  });
  for (const id of [seller, second]) await setOwnerPin(db, id, "2468", "Owner");
  await ingestInvoiceCsv(db, seller, "bills.csv", invoicesToCsv(generateInvoices(12, 42, day).rows), day);
  buyer = Number(
    (await one("select buyer_id from invoices where status='open' group by buyer_id having count(*)>=2 limit 1"))
      .buyer_id,
  );
  const rows = (
    await db.query("select id from invoices where buyer_id=$1 and status='open' order by id limit 2", [buyer])
  ).rows;
  invoice = Number(rows[0]!.id);
  other = Number(rows[1]!.id);
  await db.query("update buyers set pay_token=$1, opted_out_at=null where id=$2", [token, buyer]);
  await db.query(
    "update invoices set due_date='2026-12-15',invoice_date='2026-11-10',acceptance_date='2026-11-10' where id=any($1::bigint[])",
    [[invoice, other]],
  );
  app = createApp({
    db,
    authSecret: new TextEncoder().encode("x".repeat(32)),
    gateway: mockGateway({ publicBaseUrl: "http://test" }),
    now: () => now,
  });
  auth = await login(DEMO_SELLER.code);
  foreign = await login("OTHER");
});
afterEach(async () => {
  await db.close();
});

it("holds only the reported bill, prevents duplicate and foreign reports, allows review and resumes collection", async () => {
  const stranger = Number(
    (await one("select id from invoices where buyer_id<>$1 and status='open' limit 1", [buyer])).id,
  );
  expect((await report(stranger)).status).toBe(400);
  for (const id of [invoice, other]) {
    await db.query(
      `insert into invoice_reminders(invoice_id,offset_days,tone,planned_for,status)
    values ($1,101,'FIRM','2026-12-17','planned'),($1,102,'ESCALATE','2026-12-17','owner_action')`,
      [id],
    );
  }
  expect((await report()).status).toBe(303);
  expect((await report()).status).toBe(400);
  expect(await state()).toBe("disputed");
  expect(await page()).toContain("Missing box &lt;script&gt;");
  expect((await send("/pay", { invoice: String(invoice) })).status).toBe(400);
  expect((await send("/pay", { invoice: String(other) })).status).toBe(303);
  await expect(makePromise(db, token, [invoice], "2026-12-20", now)).rejects.toThrow();
  const tasks = await getOwnerTasks(db, seller);
  const names = tasks.map((t) => t.invoiceNumber);
  expect(names).toContain((await one("select invoice_number from invoices where id=$1", [other])).invoice_number);
  expect(names).not.toContain((await one("select invoice_number from invoices where id=$1", [invoice])).invoice_number);
  expect((await getOwnerOverview(db, seller, day)).openDisputes).toBe(1);
  await dispatchReminders(db, seller, now, memoryOutbox(), { baseUrl: "http://test" });
  const sent = await one("select invoice_ids from reminder_messages where buyer_id=$1", [buyer]);
  const ids = (sent.invoice_ids as number[]).map(Number);
  expect(ids).toContain(other);
  expect(ids).not.toContain(invoice);
  expect((await review(true, foreign)).status).toBe(409);
  expect((await review(false)).status).toBe(200);
  expect(await state()).toBe("disputed");
  expect(await page()).toContain("Delivery checked &lt;private&gt;");
  expect((await review(true)).status).toBe(200);
  expect(await state()).toBe("open");
  expect((await review(true)).status).toBe(409);
  expect((await send("/pay", { invoice: String(invoice) })).status).toBe(303);
  expect((await verifyAuditLog(db)).ok).toBe(true);
});

it("keeps proof private, validates type, prevents duplicates and downloads identical bytes", async () => {
  const data = Buffer.from("%PDF-1.4\n% fixture\n%%EOF").toString("base64");
  const input = { invoice, kind: "Transport receipt", name: "truck.pdf", data };
  expect((await post("proof", input, foreign)).status).toBe(409);
  expect((await post("proof", { ...input, data: "SGVsbG8=" })).status).toBe(409);
  const uploaded = await post("proof", input);
  expect(uploaded.status).toBe(200);
  const id = ((await uploaded.json()) as { id: number }).id;
  expect((await post("proof", input)).status).toBe(409);
  await report();
  expect(await (await get("disputes")).text()).toContain("truck.pdf");
  expect(await (await get("disputes", foreign)).text()).not.toContain("truck.pdf");
  expect(await page()).not.toContain("truck.pdf");
  expect((await get("proof/" + id, "")).status).toBe(401);
  expect((await get("proof/" + id, foreign)).status).toBe(404);
  const result = await get("proof/" + id);
  expect(result.headers.get("content-disposition")).toContain("attachment");
  expect(Buffer.from(await result.arrayBuffer()).toString("base64")).toBe(data);
});

it("cancels voice scheduling and installment promises without marking them broken", async () => {
  await scheduleVoice(
    db,
    seller,
    { invoice, days: null, date: "2026-12-20", time: "11:00", consent: true, language: "en" },
    now,
  );
  const plan = await proposePlan(db, token, invoice, ["2026-12-20", "2026-12-25"], ["", ""], now);
  await reviewPlan(db, seller, plan.id, true, "", now);
  expect((await report()).status).toBe(303);
  const { file } = (await (await get("recovery?invoice=" + invoice)).json()) as {
    file: import("@rinmukti/db").RecoveryFile;
  };
  expect(file.advice).toContain("hold");
  expect(file.events.map(e => e.kind)).not.toContain("Simulated call");
  expect(file.events.find(e => e.kind === "Installment plan")?.detail).toMatch(/Cancelled.*2026-12-20 ₹.*2026-12-25 ₹/);
  expect((await one("select state from voice_calls")).state).toBe("cancelled");
  expect((await one("select status from installment_plans")).status).toBe("cancelled");
  expect((await one("select status from invoice_promises")).status).toBe("cancelled");
});

it("preserves a confirmed payment received through an earlier link while a dispute was open", async () => {
  const link = await send("/pay", { invoice: String(invoice) });
  const path = new URL(link.headers.get("location")!).pathname;
  await report();
  expect((await app.request(path + "/pay", { method: "POST" })).status).toBe(303);
  expect(await state()).toBe("paid");
  expect((await review(true)).status).toBe(200);
  expect(await state()).toBe("paid");
});

it("limits recovery previews and downloads to the owning seller and invoice", async () => {
  const pdf = `recovery/${invoice}/pdf`;
  expect((await get(pdf, "")).status).toBe(401);
  expect((await get(pdf, foreign)).status).toBe(404);
  expect(await (await get("recovery?invoice=" + invoice, foreign)).json()).toEqual({ bills: [], soonest: [], file: null });
  await db.query("update invoices set amount=10000,amount_paid=125.25 where id=$1", [invoice]);
  await db.query(
    `insert into invoice_payments(invoice_id,amount,source,paid_on,external_ref)
    values ($1,125.25,'books_import','2026-12-14','secret-ref')`,
    [invoice],
  );
  await db.query(
    `insert into reminder_messages(seller_id,buyer_id,channel,tone,language,body,invoice_ids,provider,sent_at,sent_on,checks)
    values ($1,$2,'SMS','FIRM','en','secret-url',$3,'mock',$4,'2026-12-17','{}')`,
    [seller, buyer, [invoice, other], now],
  );
  await db.query(
    `insert into invoice_promises(seller_id,buyer_id,invoice_id,promised_on,status,made_at,decided_at)
    values ($1,$2,$3,'2026-12-16','broken','2026-12-14',$4)`,
    [seller, buyer, invoice, now],
  );
  const data = Buffer.from("%PDF-1.4\n% fixture\n%%EOF").toString("base64");
  for (const id of [invoice, other])
    expect(
      (
        await post("proof", {
          invoice: id,
          kind: "Transport receipt",
          name: id === invoice ? "truck.pdf" : "other.pdf",
          data,
        })
      ).status,
    ).toBe(200);
  const preview = (await (await get("recovery?invoice=" + invoice)).json()) as {
    file: import("@rinmukti/db").RecoveryFile;
  };
  expect(preview.file.invoice.balance).toBe("9874.75");
  expect(preview.file.events.map((e) => e.kind)).toEqual(["Payment", "Promise", "Promise update", "Reminder"]);
  expect(preview.file.events.map((e) => e.detail)).toEqual(["₹125.25 · From your books", "2026-12-16 · Missed", "2026-12-16 · Missed", "SMS · Firm · Simulated"]);
  expect(preview.file.advice).toContain("missed commitment");
  expect(preview.file.proof.map((p) => p.filename)).toEqual(["truck.pdf"]);
  expect(JSON.stringify(preview)).not.toMatch(/secret-|other\.pdf|m23-demo-buyer/);
  await report();
  expect((await get("recovery?invoice=" + invoice)).status).toBe(200);
  const response = await get(pdf);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(response.headers.get("content-type")).toBe("application/pdf");
  const bytes = Buffer.from(await response.arrayBuffer());
  expect(bytes.toString("ascii", 0, 5)).toBe("%PDF-");
  expect(bytes.toString("ascii").trimEnd().endsWith("%%EOF")).toBe(true);
  expect(await state()).toBe("disputed");
  await db.query("update invoices set status='paid',amount_paid=amount,paid_on='2026-12-17' where id=$1", [invoice]);
  expect((await get(pdf)).status).toBe(404);
});
