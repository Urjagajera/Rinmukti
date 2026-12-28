import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, expect, it } from "vitest";
import { fromPglite, getCashView, getNotices, ingestInvoiceCsv, listPlans, memoryOutbox, migrate, mockGateway, runRemindersFor, setOwnerPin, upsertSeller, type Db } from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src";

// M83: the business adds plans, the buyer answers, and every payment date shows on the calendar.
const DAY = 86_400_000;
let at = new Date("2026-12-17T11:00:00+05:30");
let db: Db, seller: number, app: ReturnType<typeof createApp>, auth: string;
const bills: Record<string, number> = {};
const owner = async (path: string, body?: unknown, as = auth) => {
  const r = await app.request("/api/owner" + path, { headers: { authorization: as, "content-type": "application/json" }, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as any };
};
const login = async (code: string) => "Bearer " + ((await (await app.request("/api/owner/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, pin: "2468" }) })).json()) as any).token;
const answer = (id: number, yes: boolean, token = "buyer-one-token") => app.request(`/b/${token}/installments/${id}`, { method: "POST", body: new URLSearchParams({ answer: yes ? "yes" : "no" }) });
const page = async () => (await app.request("/b/buyer-one-token")).text();
const status = async (bill: string) => (await db.query<{ s: string }>("select status::text as s from invoices where id = $1", [bills[bill]])).rows[0]!.s;
const offer = (over = {}) => ({ invoice: bills.A1, agreed: false, dates: ["2026-12-18", "2026-12-25", "2027-01-05"], amounts: ["", "", ""], ...over });

beforeEach(async () => {
  at = new Date("2026-12-17T11:00:00+05:30");
  db = fromPglite(new PGlite());
  await migrate(db);
  app = createApp({ db, authSecret: new TextEncoder().encode("x".repeat(32)), gateway: mockGateway({ publicBaseUrl: "http://test" }), now: () => at });
  for (const code of ["ONE", "TWO"]) {
    const id = await upsertSeller(db, { ...DEMO_SELLER, code, udyamNumber: null });
    await setOwnerPin(db, id, "2468", "Owner");
    if (code === "ONE") {
      seller = id;
      await ingestInvoiceCsv(db, id, "a.csv", "invoice_number,buyer_code,buyer_name,buyer_phone,buyer_language,buyer_city,invoice_date,due_date,amount,amount_paid,paid_on\nA1,B1,Mehta Fabrics,+919876543210,en,Surat,2026-11-01,2026-12-01,3000,0,\nA2,B2,Om Traders,+919876543211,en,Surat,2026-11-01,2026-12-05,12000,0,\n", "2026-12-17");
    }
  }
  for (const r of (await db.query<{ id: number; n: string }>("select id::int, invoice_number as n from invoices")).rows) bills[r.n] = r.id;
  await db.query("update buyers set pay_token = case buyer_code when 'B1' then 'buyer-one-token' else 'buyer-two-token' end");
  auth = await login("ONE");
});
afterEach(() => db.close());

it("waits for the buyer, who accepts through their own link only", async () => {
  const { body } = await owner("/installments", offer());
  expect(await status("A1")).toBe("open"); // nothing changes before the answer
  expect((await owner("/installments")).body[0]).toMatchObject({ status: "pending", proposedBy: "owner", answeredBy: null, requestedOn: "2026-12-17" });
  expect(await page()).toContain("offers you these installments");
  expect((await owner(`/installments/${body.id}`, { approve: true, note: "" })).status).toBe(409); // the owner cannot say yes for the buyer
  expect((await owner(`/installments/${body.id}/cash`)).status).toBe(409);
  expect((await answer(body.id, true, "buyer-two-token")).status).toBe(400);
  expect((await app.request(`/b/buyer-one-token/installments/${body.id}`, { method: "POST", body: new URLSearchParams({ answer: "maybe" }) })).status).toBe(400);
  expect((await answer(body.id, true)).status).toBe(303);
  expect((await answer(body.id, true)).status).toBe(400);
  expect(await status("A1")).toBe("promise_to_pay");
  expect((await listPlans(db, seller))[0]).toMatchObject({ status: "active", answeredBy: "buyer", answeredOn: "2026-12-17" });
  expect(await page()).toContain("Pay installment 1");
  expect((await owner("/history?group=agreements")).body.items.map((i: any) => [i.text.en.text, i.who.kind])).toEqual([["Buyer accepted the installments", "buyer"], ["Installment plan added with 3 payments", "owner"]]);
});

it("a buyer cannot accept their own request, and a refusal leaves the bill as it was", async () => {
  await app.request("/b/buyer-one-token/installments", { method: "POST", body: new URLSearchParams({ invoice: String(bills.A1), date1: "2026-12-18", date2: "2026-12-25" }) });
  const [own] = await listPlans(db, seller);
  expect((await answer(own!.id, true)).status).toBe(400);
  await owner(`/installments/${own!.id}`, { approve: false, note: "Too late" });
  const { body } = await owner("/installments", offer());
  expect((await answer(body.id, false)).status).toBe(303);
  expect(await status("A1")).toBe("open");
  expect((await listPlans(db, seller))[0]).toMatchObject({ status: "declined", answeredBy: "buyer" });
  expect(await page()).toContain("Request an installment plan");
});

it("starts at once when both already agreed, takes 12 payments, and can be cancelled", async () => {
  const dates = Array.from({ length: 12 }, (_, k) => new Date(Date.UTC(2026, 11, 20) + k * 14 * DAY).toISOString().slice(0, 10));
  const twelve = { invoice: bills.A2, agreed: true, dates, amounts: dates.map(() => "₹1,000") };
  expect((await owner("/installments", { ...twelve, dates: [...dates, "2027-06-30"], amounts: [...twelve.amounts, "1"] })).status).toBe(400);
  const { status: ok, body } = await owner("/installments", twelve);
  expect(ok).toBe(200);
  expect((await listPlans(db, seller))[0]).toMatchObject({ status: "active", answeredBy: "owner", proposedBy: "owner" });
  expect((await owner("/installments", twelve)).status).toBe(409); // one plan at a time
  await runRemindersFor(db, seller, at, memoryOutbox(), "http://test");
  expect(await status("A2")).toBe("promise_to_pay");
  expect((await owner(`/installments/${body.id}/cancel`, {})).status).toBe(200);
  expect(await status("A2")).toBe("open");
  expect((await db.query<{ s: string }>("select status as s from invoice_promises")).rows).toEqual([{ s: "cancelled" }]);
  expect((await owner(`/installments/${body.id}/cancel`, {})).status).toBe(409);
});

it("refuses bad terms, other businesses and bills that cannot have a plan", async () => {
  const other = await login("TWO");
  expect((await owner("/installments", offer(), other)).status).toBe(409);
  for (const bad of [offer({ dates: ["2026-12-17", "2026-12-25", "2027-01-05"] }), offer({ dates: ["2026-12-18"], amounts: [""] }), offer({ amounts: ["1", "1", "1"] })])
    expect((await owner("/installments", bad)).status).toBe(409);
  const { body } = await owner("/installments", offer());
  expect((await owner(`/installments/${body.id}/cancel`, {}, other)).status).toBe(409);
  expect((await owner("/installments", undefined, other)).body).toEqual([]);
  expect((await owner("/installments/bills?q=")).body.map((b: any) => b.bill)).toEqual(["A2"]); // A1 has an offer
  expect((await owner("/installments/bills?q=om tr")).body).toEqual([{ id: bills.A2, bill: "A2", buyer: "Om Traders", code: "B2", due: "2026-12-05", paise: 1_200_000 }]);
  expect((await owner("/installments/bills?q=", undefined, other)).body).toEqual([]);
});

it("puts every payment on the calendar once, and counts only agreed money", async () => {
  const { body } = await owner("/installments", offer());
  const month = async (m: string) => (await owner(`/calendar?month=${m}`)).body as { plans: any[]; items: any[] };
  expect((await month("2026-12")).plans.map((p) => [p.date, p.state, p.step, p.of])).toEqual([["2026-12-18", "off", 1, 3], ["2026-12-25", "off", 2, 3]]);
  expect((await month("2026-12")).items.filter((i) => i.kind === "installment")).toEqual([]);
  expect(await getCashView(db, seller, "2026-12-17").then((v) => JSON.stringify(v).includes("Installment"))).toBe(false);
  await answer(body.id, true);
  await db.query("insert into invoice_payments (invoice_id,source,external_ref,amount,paid_on) values ($1,'cash','x',1000,'2026-12-18')", [bills.A1]);
  await db.query("update invoices set amount_paid = 1000 where id = $1", [bills.A1]);
  expect((await month("2026-12")).plans.map((p) => p.state)).toEqual(["paid", "next"]);
  expect((await month("2027-01")).plans.map((p) => [p.date, p.state])).toEqual([["2027-01-05", "next"]]);
  at = new Date("2026-12-27T11:00:00+05:30");
  expect((await month("2026-12")).plans.map((p) => p.state)).toEqual(["paid", "late"]); // red on the first day after
  await runRemindersFor(db, seller, at, memoryOutbox(), "http://test");
  expect((await owner("/installments")).body[0]).toMatchObject({ status: "missed", missed: "2026-12-25", schedule: [{ state: "paid" }, { state: "late" }, { state: "next" }] });
  // A new plan replaces the missed one.
  await owner("/installments", offer({ agreed: true, dates: ["2026-12-30", "2027-01-06"], amounts: ["", ""] }));
  expect((await month("2026-12")).plans.map((p) => p.date)).toEqual(["2026-12-30"]);
  expect((await getNotices(db, seller, "2026-12-27")).items.filter((i) => i.kind === "installment")).toHaveLength(1);
});
