import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { fromPglite, ingestInvoiceCsv, migrate, mockGateway, setOwnerPin, upsertSeller, type Db } from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src";

// M55: seven payments with a known history each, checked by hand. The window is 26 November to 25 December.
const ASOF = "2026-12-25";
const NOW = new Date("2026-12-25T12:00:00+05:30");
const ist = (s: string) => new Date(`${s}:00+05:30`);
let db: Db;
let mine: number;
let app: ReturnType<typeof createApp>;
const tokens: Record<string, string> = {};
const ids: Record<string, number> = {};
const get = async (who: string, path: string) => (await (await app.request(path, { headers: { authorization: `Bearer ${tokens[who]}` } })).json()) as any;

const remind = (bill: string, at: string, change: { delivery?: string; opened?: string } = {}) => db.query(
  `insert into reminder_messages (seller_id, buyer_id, channel, tone, language, body, invoice_ids, provider, sent_at, sent_on, checks, delivery, recipient, delivery_key, link_opened_at)
   select i.seller_id, i.buyer_id, 'EMAIL', 'FIRM', 'en', 'x', array[i.id], 'x', $2::timestamptz, $2::timestamptz::date, '[]', $3, 'a@b.in', gen_random_uuid(), $4 from invoices i where i.id = $1`,
  [ids[bill], ist(at), change.delivery ?? "delivered", change.opened ? ist(change.opened) : null]);

beforeAll(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  app = createApp({ db, authSecret: new TextEncoder().encode("x".repeat(32)), gateway: mockGateway({ publicBaseUrl: "http://test" }), now: () => NOW });
  const paid = (n: string, amount: number, on: string, buyer = "B1") => `${n},${buyer},Buyer ${buyer},+919876543210,en,Surat,2026-10-01,2026-11-15,${amount},${amount},${on}`;
  for (const code of ["TAPI", "OTHER"]) {
    const id = await upsertSeller(db, { ...DEMO_SELLER, code, udyamNumber: code === "TAPI" ? DEMO_SELLER.udyamNumber : null });
    await setOwnerPin(db, id, "8642");
    if (code === "TAPI") mine = id;
    await ingestInvoiceCsv(db, id, "x.csv", ["invoice_number,buyer_code,buyer_name,buyer_phone,buyer_language,buyer_city,invoice_date,due_date,amount,amount_paid,paid_on",
      ...(code === "OTHER" ? [paid("Z1", 9999, "2026-12-20")] : [
        paid("REMIND", 1000, "2026-12-20"), paid("SAMEDAY", 200, "2026-12-20"), paid("PROMISE", 300.5, "2026-12-21"), paid("CALL", 400, "2026-12-22"),
        paid("NONE", 500, "2026-12-23"), paid("OLD", 7777, "2026-11-25"), paid("FAILED", 600, "2026-12-24"),
        "ONLINE,B2,Buyer B2,+919876543210,en,Surat,2026-10-01,2026-11-15,800,0,", "NEW,B3,Buyer B3,+919876543210,en,Surat,2026-12-20,2027-02-15,100,0,",
      ])].join("\n"), ASOF);
    const r = await app.request("/api/owner/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, pin: "8642" }) });
    tokens[code] = ((await r.json()) as { token: string }).token;
  }
  for (const r of (await db.query<{ id: number; n: string }>("select id::int, invoice_number as n from invoices where seller_id = $1", [mine])).rows) ids[r.n] = r.id;

  await remind("REMIND", "2026-12-10T11:00", { opened: "2026-12-12T09:00" }); // opened later, but the next reminder is later still
  await remind("REMIND", "2026-12-18T11:00");
  await remind("SAMEDAY", "2026-12-20T11:00"); // the books give no time of day, so this may have come after
  await remind("PROMISE", "2026-12-15T11:00", { delivery: "simulated" });
  await db.query("insert into invoice_promises (seller_id, buyer_id, invoice_id, promised_on, status, made_at) select seller_id, buyer_id, id, '2026-12-21', 'kept', $2 from invoices where id = $1", [ids.PROMISE, ist("2026-12-16T10:00")]);
  await remind("CALL", "2026-12-15T11:00", { delivery: "simulated" });
  await db.query("insert into invoice_reminders (invoice_id, offset_days, tone, planned_for, status, owner_done_at, owner_note) values ($1, 99, 'ESCALATE', '2026-12-19', 'owner_action', $2, 'Called')", [ids.CALL, ist("2026-12-19T10:00")]);
  await remind("NONE", "2026-11-01T11:00"); // too long ago
  await remind("FAILED", "2026-12-23T11:00", { delivery: "failed" }); // never reached the buyer
  // Paid online at 15:00: opened the link at 14:55, and got another reminder afterwards.
  await remind("ONLINE", "2026-12-24T11:00", { opened: "2026-12-24T14:55" });
  await remind("ONLINE", "2026-12-24T18:00", { delivery: "simulated" });
  await db.query(
    `with link as (insert into invoice_payment_links (seller_id, buyer_id, invoice_ids, provider, reference_id, amount_paise, expires_at) select seller_id, buyer_id, array[id], 'mock', 'r1', 80000, now() from invoices where id = $1 returning id, buyer_id),
          pay as (insert into invoice_gateway_payments (link_id, buyer_id, provider, provider_payment_id, amount_paise, paid_at, receipt_no, receipt_token) select id, buyer_id, 'mock', 'p1', 80000, $2, 'R1', 'T1' from link returning id)
     insert into invoice_payments (invoice_id, source, external_ref, amount, paid_on, gateway_payment_id) select $1, 'gateway', 'p1', 800, '2026-12-24', id from pay`,
    [ids.ONLINE, ist("2026-12-24T15:00")]);
  await db.query("update invoices set amount_paid = 800, status = 'paid', paid_on = '2026-12-24' where id = $1", [ids.ONLINE]);
});
afterAll(() => db.close());

it("counts each payment once, against the last thing that came before it", async () => {
  const { story } = await get("TAPI", "/api/owner/cash-cycle");
  expect(Object.fromEntries(story.recent.map((r: any) => [r.number, [r.kind, r.actionOn]]))).toEqual({
    REMIND: ["reminder", "2026-12-18"], SAMEDAY: ["nothing", null], PROMISE: ["promise", "2026-12-16"], CALL: ["follow_up", "2026-12-19"],
    NONE: ["nothing", null], FAILED: ["nothing", null], ONLINE: ["link", "2026-12-24"],
  });
  expect(story.groups).toEqual([
    { kind: "link", payments: 1, amount: 800 }, { kind: "promise", payments: 1, amount: 300.5 }, { kind: "follow_up", payments: 1, amount: 400 },
    { kind: "reminder", payments: 1, amount: 1000 }, { kind: "nothing", payments: 3, amount: 1300 },
  ]);
});

it("adds up to the overview, and shows no other business's money", async () => {
  const { story } = await get("TAPI", "/api/owner/cash-cycle");
  const { received } = await get("TAPI", "/api/owner/overview");
  expect(story.total).toEqual({ payments: 7, amount: 3800.5 });
  expect([received.payments30Days, received.last30Days]).toEqual([7, 3800.5]);
  expect(story.groups.reduce((s: number, g: any) => s + g.amount, 0)).toBeCloseTo(story.total.amount, 2);
  expect(story.demo).toBe(true);
  const other = (await get("OTHER", "/api/owner/cash-cycle")).story;
  expect(other).toMatchObject({ demo: false, total: { payments: 1, amount: 9999 }, groups: [{ kind: "nothing", payments: 1 }] });
});

it("starts comparing from the first real reminder, except in the demo business", async () => {
  expect(await get("TAPI", "/api/owner/cash-cycle")).toMatchObject({ remindersStartedOn: "2026-11-01", daysSinceStart: 54, minDays: 30 });
  const simulated = (delivery: string) => db.query(
    `insert into reminder_messages (seller_id, buyer_id, channel, tone, language, body, invoice_ids, provider, sent_at, sent_on, checks, delivery, recipient, delivery_key)
     select i.seller_id, i.buyer_id, 'EMAIL', 'FIRM', 'en', 'x', array[i.id], 'x', '2026-12-01T06:00:00Z', '2026-12-01', '[]', $1, 'a@b.in', gen_random_uuid() from invoices i where i.invoice_number = 'Z1'`, [delivery]);
  await simulated("simulated");
  await simulated("failed");
  expect(await get("OTHER", "/api/owner/cash-cycle")).toMatchObject({ remindersStartedOn: null, since: { invoicesPaid: 0 } });
  await simulated("delivered");
  expect(await get("OTHER", "/api/owner/cash-cycle")).toMatchObject({ remindersStartedOn: "2026-12-01", daysSinceStart: 24 });
});

it("measures the days from bill to payment, and says how many bills are still unpaid", async () => {
  const cc = await get("TAPI", "/api/owner/cash-cycle");
  // The first reminder was on 1 November, so all eight paid bills came after it.
  expect(cc.since).toMatchObject({ invoicesPaid: 8, avgDaysToPay: 78.6 }); // 80, 80, 81, 82, 83, 55, 84, 84 days: 629 / 8
  expect(cc.stillLate).toBe(0);
  await db.query("update invoices set due_date = '2026-12-21' where id = $1", [ids.NEW]);
  expect((await get("TAPI", "/api/owner/cash-cycle")).stillLate).toBe(1);
  await db.query("update invoices set due_date = '2027-02-15' where id = $1", [ids.NEW]);
});

it("marks a buyer with nothing paid yet as new", async () => {
  const { items } = await get("TAPI", "/api/owner/receivables");
  expect(items.map((i: any) => [i.invoiceNumber, i.band, i.newBuyer])).toEqual([["NEW", "LOW", true]]);
  const { buyers } = await get("TAPI", "/api/owner/buyers");
  expect(Object.fromEntries(buyers.map((b: any) => [b.buyerCode, b.newBuyer]))).toEqual({ B1: false, B2: false, B3: true });
});
