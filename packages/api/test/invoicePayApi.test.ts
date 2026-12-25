import { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import {
  dispatchReminders,
  fromPglite,
  ingestInvoiceCsv,
  memoryOutbox,
  migrate,
  mockGateway,
  upsertSeller,
  type Db,
  type PaymentGateway,
} from "@rinmukti/db";
import { DEMO_SELLER, generateInvoices, invoicesToCsv } from "@rinmukti/seed";
import { createApp } from "../src";

const ASOF = "2026-12-17";
const NOW = new Date("2026-12-17T11:00:00+05:30");
const data = generateInvoices(12, 42, ASOF); // small: every test builds its own database

let db: Db;
let gateway: PaymentGateway;
let app: ReturnType<typeof createApp>;
let sellerId: number;

beforeEach(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  sellerId = await upsertSeller(db, DEMO_SELLER);
  await ingestInvoiceCsv(db, sellerId, "a.csv", invoicesToCsv(data.rows), ASOF);
  await db.query("update buyers set preferred_language = 'en'"); // the page follows the buyer; buyerLanguages.test.ts has the others
  gateway = mockGateway({ publicBaseUrl: "http://test" });
  app = createApp({ db, authSecret: new TextEncoder().encode("x".repeat(32)), gateway, now: () => NOW });
});

/** A buyer with at least two payable invoices, with a payment-page token. */
async function buyerWithInvoices(min = 2) {
  const r = await db.query<{ id: number }>(
    `select buyer_id as id from invoices where status in ('open', 'part_paid') group by buyer_id
      having count(*) >= $1 order by buyer_id limit 1`,
    [min],
  );
  const id = Number(r.rows[0]!.id);
  const token = `tok${id}abcdefgh`;
  await db.query("update buyers set pay_token = $2 where id = $1", [id, token]);
  const inv = await db.query<{ id: number }>(
    "select id from invoices where buyer_id = $1 and status in ('open', 'part_paid') order by due_date, id",
    [id],
  );
  return { buyerId: id, token, invoiceIds: inv.rows.map((x) => Number(x.id)) };
}

const form = (fields: Array<[string, string]>) => {
  const f = new URLSearchParams();
  for (const [k, v] of fields) f.append(k, v);
  return { method: "POST", body: f, headers: { "content-type": "application/x-www-form-urlencoded" } };
};
const pathOf = (res: Response) => new URL(res.headers.get("location")!, "http://test").pathname;
const n = async (sql: string, p: unknown[] = []) => (await db.query<{ n: number }>(`select count(*)::int as n from ${sql}`, p)).rows[0]!.n;

describe("buyer payment page", () => {
  it("shows what is due, and 404 for an unknown link", async () => {
    const b = await buyerWithInvoices();
    const res = await app.request(`/b/${b.token}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Tapi Demo Weaves");
    expect(html).toContain("Pay all");
    expect((await app.request("/b/doesnotexist1")).status).toBe(404);
  });

  it("counts opening the page as a response to the latest reminder", async () => {
    const outbox = memoryOutbox();
    await dispatchReminders(db, sellerId, NOW, outbox, { baseUrl: "http://test" });
    const token = outbox.sent[0]!.body.match(/\/b\/(\S+)/)![1]!;
    await app.request(`/b/${token}`);
    expect(await n("reminder_messages where link_opened_at is not null")).toBe(1);
  });
});

describe("paying", () => {
  it("pays all invoices only when the gateway confirms, posts once, issues a receipt and stops reminders", async () => {
    const b = await buyerWithInvoices();
    expect(await n("invoice_reminders where invoice_id = any($1::bigint[]) and status = 'planned'", [b.invoiceIds])).toBeGreaterThan(0);

    const pay = await app.request(`/b/${b.token}/pay`, form([["all", "1"]]));
    expect(pay.status).toBe(303);
    const checkout = pathOf(pay);
    expect(checkout).toMatch(/^\/pay\/mock\/plink_mock_/);
    // Nothing is paid until the gateway confirms.
    expect(await n("invoices where id = any($1::bigint[]) and status = 'paid'", [b.invoiceIds])).toBe(0);
    // Asking again gives the same link, not a second one.
    expect(pathOf(await app.request(`/b/${b.token}/pay`, form([["all", "1"]])))).toBe(checkout);
    expect(await n("invoice_payment_links where buyer_id = $1", [b.buyerId])).toBe(1);

    const paid = await app.request(`${checkout}/pay`, { method: "POST" });
    expect(paid.status).toBe(303);
    const receipt = pathOf(paid);
    expect(receipt).toMatch(/^\/ir\/[0-9a-f]{32}$/);
    const receiptHtml = await (await app.request(receipt)).text();
    expect(receiptHtml).toContain("PAYMENT CONFIRMED");
    expect(receiptHtml).toContain(`${DEMO_SELLER.code}-2026-`);

    expect(await n("invoices where id = any($1::bigint[]) and status = 'paid' and amount_paid = amount and paid_on is not null", [b.invoiceIds])).toBe(b.invoiceIds.length);
    expect(await n("invoice_reminders where invoice_id = any($1::bigint[]) and status = 'planned'", [b.invoiceIds])).toBe(0);
    expect(await (await app.request(`/b/${b.token}`)).text()).toContain("Nothing is due");

    // Gateways deliver at least once: replays post nothing.
    const same = await (await app.request(`${checkout}/replay?mode=same`, { method: "POST" })).text();
    expect(same).toContain("duplicate_event");
    const newId = await (await app.request(`${checkout}/replay?mode=new-event-id`, { method: "POST" })).text();
    expect(newId).toContain("duplicate_payment");
    expect(await n("invoice_gateway_payments")).toBe(1);
    expect(await n("audit_log where action = 'invoice_payment.confirmed'")).toBe(1);
  });

  it("pays only the selected invoice", async () => {
    const b = await buyerWithInvoices();
    const [first, ...rest] = b.invoiceIds;
    const pay = await app.request(`/b/${b.token}/pay`, form([["invoice", String(first)]]));
    await app.request(`${pathOf(pay)}/pay`, { method: "POST" });
    expect(await n("invoices where id = $1 and status = 'paid'", [first])).toBe(1);
    expect(await n("invoices where id = any($1::bigint[]) and status = 'paid'", [rest])).toBe(0);
  });

  it("refuses disputed invoices, other buyers' invoices and an empty choice", async () => {
    const b = await buyerWithInvoices();
    await db.query("update invoices set status = 'disputed' where id = $1", [b.invoiceIds[0]]);
    const disputed = await app.request(`/b/${b.token}/pay`, form([["invoice", String(b.invoiceIds[0])]]));
    expect(disputed.status).toBe(400);
    expect(await disputed.text()).toContain("cannot be paid here");

    const other = (await db.query<{ id: number }>("select id from invoices where buyer_id <> $1 and status = 'open' limit 1", [b.buyerId])).rows[0]!.id;
    expect((await app.request(`/b/${b.token}/pay`, form([["invoice", String(other)]]))).status).toBe(400);
    const none = await app.request(`/b/${b.token}/pay`, form([]));
    expect(none.status).toBe(400);
    expect(await none.text()).toContain("Choose at least one invoice");
    expect(await n("invoice_payment_links")).toBe(0);
  });

  it("keeps money above what is still due as unallocated credit", async () => {
    const b = await buyerWithInvoices();
    const [first] = b.invoiceIds;
    const linkAll = pathOf(await app.request(`/b/${b.token}/pay`, form([["all", "1"]])));
    const linkFirst = pathOf(await app.request(`/b/${b.token}/pay`, form([["invoice", String(first)]])));
    await app.request(`${linkFirst}/pay`, { method: "POST" }); // first invoice settled through its own link
    const firstOwed = Number((await db.query<{ a: string }>("select (amount * 100)::bigint::text as a from invoices where id = $1", [first])).rows[0]!.a);

    const receipt = pathOf(await app.request(`${linkAll}/pay`, { method: "POST" }));
    const g = (await db.query<{ unallocated: string }>("select unallocated_paise::text as unallocated from invoice_gateway_payments order by id desc limit 1")).rows[0]!;
    expect(Number(g.unallocated)).toBe(firstOwed);
    expect(await n("invoices where id = any($1::bigint[]) and status = 'paid'", [b.invoiceIds])).toBe(b.invoiceIds.length);
    expect(await (await app.request(receipt)).text()).toContain("Not applied to an invoice");
  });
});

describe("promising a date", () => {
  it("shows the form, records the date, and an online payment in time keeps the promise", async () => {
    const b = await buyerWithInvoices();
    await db.query("update invoices set due_date = $2::date - 3, invoice_date = $2::date - 30, acceptance_date = $2::date - 30 where id = any($1::bigint[])", [b.invoiceIds, ASOF]);
    const html = await (await app.request(`/b/${b.token}`)).text();
    expect(html).toContain("Can't pay today?");
    expect(html).toContain('min="2026-12-17" max="2027-01-01"');

    const picks = b.invoiceIds.map((i) => ["invoice", String(i)] as [string, string]);
    const bad = await app.request(`/b/${b.token}/promise`, form([...picks, ["date", "2027-06-01"]]));
    expect(bad.status).toBe(400);
    expect(await bad.text()).toContain("within the next 15 days");

    const ok = await app.request(`/b/${b.token}/promise`, form([...picks, ["date", "2027-01-01"]]));
    expect(ok.status).toBe(303);
    const after = await (await app.request(pathOf(ok))).text();
    expect(after).toContain("by 1 Jan 2027");
    expect(after).toContain("Pay all"); // paying earlier stays possible
    expect((await app.request("/b/doesnotexist1/promise", form([["date", "2026-12-20"]]))).status).toBe(404);

    const pay = await app.request(`/b/${b.token}/pay`, form([["all", "1"]]));
    await app.request(`${pathOf(pay)}/pay`, { method: "POST" });
    expect(await n("invoices where id = any($1::bigint[]) and status = 'paid'", [b.invoiceIds])).toBe(b.invoiceIds.length);
    expect(await n("invoice_promises where status = 'kept'")).toBe(b.invoiceIds.length);
  });
});
