import { rankCalls } from "@rinmukti/core";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, expect, it } from "vitest";
import { fromPglite, getPlanCash, migrate, mockGateway, verifyAuditLog, type CashView, type Db, type PlanCash } from "@rinmukti/db";
import { createApp } from "../src";
import { buildDemoStory, DEMO_LOGIN } from "../src/demoStory";

// The figures in docs/demo-script.md, on Monday 4 January 2027.
const now = new Date("2027-01-04T10:30:00+05:30");
let db: Db, app: ReturnType<typeof createApp>, auth = "", story: Awaited<ReturnType<typeof buildDemoStory>>;
const post = (path: string, body: Record<string, string>) => app.request(path, { method: "POST", body: new URLSearchParams(body) });
async function owner<T = any>(path: string, body?: object, status = 200) {
  const res = await app.request("/api/owner/" + path, {
    method: body ? "POST" : "GET",
    headers: { authorization: auth, "content-type": "application/json" },
    body: body && JSON.stringify(body),
  });
  const json = await res.json();
  expect(res.status, `${path} ${JSON.stringify(json)}`).toBe(status);
  return json as T;
}

beforeEach(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  story = await buildDemoStory(db, now);
  app = createApp({ db, authSecret: new TextEncoder().encode("x".repeat(32)), gateway: mockGateway({ publicBaseUrl: "http://test" }), publicBaseUrl: "http://test", now: () => now });
  auth = "Bearer " + (await owner<{ token: string }>("login", DEMO_LOGIN)).token;
});
afterEach(() => db.close());

it("M75: the three-minute demo shows the figures its script says, from the shortage to one receipt", async () => {
  // 0-40 s: payroll is short, and Mehta's bill is the one to look at, with a reason.
  expect((await owner<CashView>("cash")).forecast).toMatchObject({ expected: { shortOn: "2027-01-08" } });
  const { items } = await owner("receivables");
  expect(items[0]).toMatchObject({ buyerName: "Mehta Garments", invoiceNumber: "SF118", outstanding: 200000 });
  expect(items[0].band).toBe("HIGH");
  expect(items[0].reasons.length).toBeGreaterThan(0);

  // 40-80 s: the message that went out, the bill under dispute that is left alone, and dates that count for nothing yet.
  const { items: messages } = await owner("deliveries");
  expect(messages.some((m: any) => m.buyerName === "Mehta Garments")).toBe(true);
  expect(items.find((i: any) => i.invoiceNumber === "SF121")).toMatchObject({ status: "disputed" });
  const [asked] = await owner("installments");
  expect(asked).toMatchObject({ name: "Mehta Garments", status: "pending", promises: { settled: 3, kept: 1, missed: 2 } });
  expect((await owner<CashView>("cash")).comparison!.receipts.some((r) => r.source === "Installment")).toBe(false);

  // 80-130 s: every row of the shared example.
  const offer = await owner<Extract<PlanCash, { ready: true }>>(`installments/${asked.id}/cash`);
  expect(offer).toMatchObject({
    verdict: "ask", need: 6000000,
    offer: { shortOn: "2027-01-08", paying: ["Staff pay"], belowZero: 3000000, gap: 4000000 },
    revised: { split: [{ date: "2027-01-07", paise: 6000000 }, { date: "2027-01-11", paise: 14000000 }], result: { gap: 0 } },
    late: { gap: 6000000 },
  });
  await owner("installments/" + asked.id, { approve: false, note: offer.request });
  expect(await (await app.request(story.buyerPage)).text()).toContain("₹60,000");

  // 130-180 s: the buyer offers the new split, the owner approves it, and the first part is paid once.
  const invoice = String(asked.invoice);
  expect((await post(story.buyerPage + "/installments", { invoice, date1: "2027-01-07", amount1: "60000", date2: "2027-01-11", amount2: "140000" })).status).toBe(303);
  const [revised] = await owner("installments");
  await owner("installments/" + revised.id, { approve: true, note: "Agreed" });
  const first = { invoice, plan: String(revised.id), step: "0", remaining: "6000000" };
  const checkout = new URL((await post(story.buyerPage + "/pay", first)).headers.get("location")!).pathname;
  await post(checkout + "/pay", {});
  const after = async () => ({
    bill: (await owner("receivables")).items.find((i: any) => i.invoiceNumber === "SF118").outstanding,
    received: (await db.query("select amount::float8 as amount, source from invoice_payments where invoice_id = $1", [invoice])).rows,
    left: (await owner("installments"))[0].schedule.map((s: any) => s.remaining),
    cash: (({ comparison, forecast }) => ({ start: comparison!.startBalance, shortOn: forecast!.expected.shortOn }))(await owner<CashView>("cash")),
  });
  const once = await after();
  expect(once).toEqual({ bill: 140000, received: [{ amount: 60000, source: "gateway" }], left: [0, 14000000], cash: { start: 130000, shortOn: null } });

  // Pressing again, or the payment company repeating itself, changes nothing.
  await post(checkout + "/pay", {});
  for (const mode of ["same", "new-event-id"]) await post(`${checkout}/replay?mode=${mode}`, {});
  expect((await post(story.buyerPage + "/pay", first)).status).not.toBe(303);
  expect(await after()).toEqual(once);
  expect((await verifyAuditLog(db)).ok).toBe(true);
});

it("M75: the same figures appear whatever the day or hour of the demo", async () => {
  // One set-up database, copied for each day.
  const ready = new PGlite();
  await migrate(fromPglite(ready));
  await Promise.all(["2027-01-05T09:00", "2027-01-06T13:00", "2027-01-07T23:30", "2027-01-08T00:10", "2027-01-09T10:00", "2027-01-10T18:00"].map(async (at) => {
    const other = fromPglite((await ready.clone()) as PGlite);
    const when = new Date(at + ":00+05:30");
    const s = await buildDemoStory(other, when);
    const q = async (sql: string) => Number((await other.query<{ n: number }>(sql)).rows[0]!.n);
    const seller = await q("select id::int as n from sellers");
    const plan = await getPlanCash(other, seller, await q("select id::int as n from installment_plans"), at.slice(0, 10));
    expect(plan, at).toMatchObject({ verdict: "ask", need: 6000000, offer: { shortOn: s.payroll, belowZero: 3000000, gap: 4000000 }, late: { gap: 6000000 } });
    expect(await q("select count(*)::int as n from reminder_messages m join buyers b on b.id = m.buyer_id where b.buyer_code = 'MEHTA'"), at).toBeGreaterThan(0);
    await other.close();
  }));
  await ready.close();
}, 60_000);

it("removes blocked calls from both cash views without changing receivables or payroll", async () => {
  const cash = () => owner<CashView>("cash");
  const before = await cash();
  expect(rankCalls(before.comparison!).map(c => c.code)).toContain("MEHTA");
  expect(before.forecast!.shortfall!.canHelp.map(c => c.buyerCode)).toContain("MEHTA");
  const blocked = async () => {
    const after = await cash();
    expect(after.forecast!.days).toEqual(before.forecast!.days);
    expect(after.forecast!.expected.shortOn).toBe("2027-01-08");
    expect(after.forecast!.call!.buyers).toEqual([]);
    expect(after.forecast!.shortfall!.canHelp).toEqual([]);
    expect(rankCalls(after.comparison!)).toEqual([]);
    expect(after.comparison!.open.find(b => b.code === "MEHTA")?.paise).toBe(20000000);
  };
  await db.query("update buyers set opted_out_at = $1 where buyer_code = 'MEHTA'", [now]);
  await blocked();
  await db.query("update buyers set opted_out_at = null, voice_stopped = true where buyer_code = 'MEHTA'");
  await blocked();
  await db.query("update buyers set voice_stopped = false where buyer_code = 'MEHTA'");
  expect(rankCalls((await cash()).comparison!)).toHaveLength(1);
  await db.query(`insert into payment_proofs (seller_id, buyer_id, invoice_ids, method, amount_paise, paid_on, mime, digest, content, sent_at)
    select seller_id, buyer_id, array[id], 'bank', 10000, '2027-01-04', 'image/png', 'demo', 'demo', $1
    from invoices where invoice_number = 'SF118'`, [now]);
  await blocked();
});

it("rechecks stops on a previously available task before opening the phone or WhatsApp", async () => {
  await db.query("update buyers set whatsapp_opt_in=true where buyer_code='MEHTA'");
  await db.query(`insert into invoice_reminders (invoice_id,offset_days,tone,planned_for,status,decided_at)
    select id,99,'ESCALATE','2027-01-04','owner_action',$1 from invoices where invoice_number='SF118'`, [now]);
  const tasks = async () => (await owner("tasks")).tasks.find((t: any) => t.invoiceNumber === "SF118");
  const task = await tasks();
  expect((await owner("buyers/MEHTA")).canCall).toBe(true);
  expect((await owner("cash")).callable).toContain("MEHTA");
  expect(task).toMatchObject({ canCall: true, whatsapp: { ready: true } });
  const path = "tasks/" + task.reminderId + "/contact";
  expect((await owner(path, { channel: "call" })).url).toMatch(/^tel:/);
  await db.query("update buyers set voice_stopped=true where buyer_code='MEHTA'");
  await owner(path, { channel: "call" }, 409);
  expect((await owner("buyers/MEHTA")).canCall).toBe(false);
  expect((await owner("cash")).callable ?? []).not.toContain("MEHTA");
  expect((await owner(path, { channel: "whatsapp" })).url).toMatch(/^https:\/\/wa\.me\//);
  await db.query("update buyers set opted_out_at=$1 where buyer_code='MEHTA'", [now]);
  await owner(path, { channel: "whatsapp" }, 409);
  expect(await tasks()).toMatchObject({ canCall: false, whatsapp: { blocked: "opted_out" }, outstanding: 200000 });
  await owner("tasks/999999/contact", { channel: "call" }, 409);
});
