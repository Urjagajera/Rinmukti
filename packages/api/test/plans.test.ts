/** M64: what a month used, the owner's limits, and a plan that starts, changes, fails and ends. No payment company, no charge. */
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { applyPlanEvent, choosePlan, monthAfter, nextCharge, NO_PLAN, PLANS, planToday, type PlanState } from "@rinmukti/core";
import { dispatchVoice, fromPglite, getUsage, migrate, mockGateway, recordPlanEvent, setOwnerPin, upsertSeller, type Db } from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src/app";

const paid = (plan: "STARTER" | "GROWTH", from: string) => ({ kind: "paid" as const, plan, from, until: monthAfter(from) });
const starter = applyPlanEvent(choosePlan(NO_PLAN, "STARTER", "2026-12-10"), paid("STARTER", "2026-12-10"))!;

it("a plan starts only when its payment is reported, and ends without a charge when it is cancelled", () => {
  const picked = choosePlan(NO_PLAN, "STARTER", "2026-12-10");
  expect(planToday(picked, "2026-12-10")).toBe("PILOT");
  expect(nextCharge(picked, "2026-12-10")).toEqual({ on: "2026-12-10", plan: "STARTER", amount: 499 });
  expect(nextCharge(NO_PLAN, "2026-12-10")).toBeNull();
  expect(nextCharge(starter, "2026-12-11")).toEqual({ on: "2027-01-10", plan: "STARTER", amount: 499 });

  const cancelled = choosePlan(starter, "PILOT", "2026-12-20");
  expect(planToday(cancelled, "2027-01-09")).toBe("STARTER"); // it was paid for
  expect(planToday(cancelled, "2027-01-10")).toBe("PILOT");
  expect(nextCharge(cancelled, "2026-12-20")).toBeNull();
  expect(applyPlanEvent(cancelled, paid("STARTER", "2027-01-10"))).toBeNull(); // a charge nobody agreed to buys nothing
  expect(choosePlan(cancelled, "STARTER", "2026-12-21")).toEqual(starter);
});

it("upgrade, downgrade and a failed payment", () => {
  const up = choosePlan(starter, "GROWTH", "2026-12-15");
  expect(planToday(up, "2026-12-15")).toBe("STARTER");
  expect(applyPlanEvent(up, { ...paid("GROWTH", "2026-12-15"), kind: "failed" })).toEqual({ ...starter, failed: true });
  const growth = applyPlanEvent(up, paid("GROWTH", "2026-12-15"))!;
  expect(growth).toMatchObject({ plan: "GROWTH", until: "2027-01-15", failed: false });

  const down = choosePlan(growth, "STARTER", "2026-12-20");
  expect([planToday(down, "2027-01-14"), planToday(down, "2027-01-15")]).toEqual(["GROWTH", "STARTER"]);
  expect(nextCharge(down, "2026-12-20")).toEqual({ on: "2027-01-15", plan: "STARTER", amount: 499 });

  const late = applyPlanEvent(starter, { ...paid("STARTER", "2027-01-10"), kind: "failed" }) as PlanState;
  expect([planToday(late, "2027-01-16"), planToday(late, "2027-01-17")]).toEqual(["STARTER", "PILOT"]); // a week to put it right
  expect(applyPlanEvent(late, paid("STARTER", "2027-01-10"))).toMatchObject({ until: "2027-02-10", failed: false });
  expect(applyPlanEvent(starter, paid("STARTER", "2026-12-10"))).toBeNull(); // last month's report, again
  expect([monthAfter("2026-01-31"), monthAfter("2026-12-31"), monthAfter("2028-01-30")]).toEqual(["2026-02-28", "2027-01-31", "2028-02-29"]);
});

const phone = "+919876543210", at = new Date("2026-12-17T11:00:00+05:30");
const gateway = mockGateway({ publicBaseUrl: "http://test" });
let db: Db, app: ReturnType<typeof createApp>, demo: number, other: number, tokens: string[];
/** The dialler marks each call as answered, or as the test says. */
let result: string | null;
const dial = vi.fn(async (id: number) => { if (result) await db.query("update voice_calls set state = 'closed', reason = $2 where id = $1", [id, `Twilio · ${result}`]); });
const dialer = { allows: () => true, speechEnabled: false, dial };
const call = async (path: string, body?: object, who = 0) => {
  const r = await app.request(`/api/owner${path}`, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", authorization: `Bearer ${tokens[who]}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: (await r.json()) as any };
};
/** One bill of a new buyer, with a call due now. */
let seq = 0;
async function due(seller = demo) {
  const n = ++seq;
  await db.query(
    `with b as (insert into buyers (seller_id, buyer_code, name, phone) values ($1, $2, $2, $3) returning id),
       i as (insert into invoices (seller_id, buyer_id, invoice_number, invoice_date, acceptance_date, due_date, amount) select $1, id, $2, '2026-12-01', '2026-12-01', '2026-12-19', 1000 from b returning id)
     insert into voice_calls (invoice_id, consent_phone, language, scheduled_at, created_at, delivery) select id, $3, 'en', $4, $4, 'twilio' from i`, [seller, `P${n}`, phone, at]);
}
const limits = (more: object) => call("/usage/limits", { callsOn: true, calls: null, emails: null, ...more });

beforeAll(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  demo = await upsertSeller(db, DEMO_SELLER);
  other = await upsertSeller(db, { ...DEMO_SELLER, code: "OTHER", legalName: "Real Mills", udyamNumber: "UDYAM-GJ-22-0000001" } as never);
  for (const id of [demo, other]) await setOwnerPin(db, id, "2468");
  app = createApp({ db, gateway, now: () => at, authSecret: new Uint8Array(32) });
  tokens = await Promise.all(["TAPI", "OTHER"].map(async (code) =>
    ((await (await app.request("/api/owner/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, pin: "2468" }) })).json()) as { token: string }).token));
});
beforeEach(async () => { await db.exec("delete from voice_calls; delete from plan_events; delete from seller_plans"); dial.mockClear(); result = "completed"; });

it("two runs at once cannot place more calls than the limit, and unanswered ones give their place back", async () => {
  await limits({ calls: 2 });
  for (let i = 0; i < 4; i++) await due();
  result = null; // still ringing
  await Promise.all([dispatchVoice(db, demo, at, dialer), dispatchVoice(db, demo, at, dialer)]);
  expect(dial).toHaveBeenCalledTimes(2);
  expect((await call("/usage")).body.calls).toMatchObject({ used: 0, reserved: 2, free: 0, allowed: 2, included: PLANS.PILOT.calls });
  expect((await db.query("select distinct reason from voice_calls where state = 'skipped'")).rows).toEqual([{ reason: "This month's calls are used up" }]);

  await db.exec("update voice_calls set state = 'closed', reason = 'Twilio · busy' where id = (select min(id) from voice_calls where state = 'dialing')");
  // A result we never learned may have been a real call.
  await db.exec("update voice_calls set state = 'closed', reason = 'Twilio · unknown' where state = 'dialing'");
  expect((await call("/usage")).body.calls).toMatchObject({ used: 1, reserved: 0, free: 1 });
  await due(); await due();
  await dispatchVoice(db, demo, at, dialer);
  expect(dial).toHaveBeenCalledTimes(3);
  // Last month does not count, and neither does anyone else.
  await db.exec("update voice_calls set attempted_at = '2026-11-30T18:29:00Z' where attempted_at is not null");
  expect((await call("/usage")).body.calls.used).toBe(0);
  expect((await call("/usage", undefined, 1)).body.calls).toMatchObject({ used: 0, limit: null });
});

it("the switch stops calls that were already planned, and emails stop at the owner's limit", async () => {
  await due();
  await limits({ callsOn: false, emails: 0 });
  await dispatchVoice(db, demo, at, dialer);
  expect(dial).not.toHaveBeenCalled();
  expect((await db.query("select state, reason from voice_calls")).rows).toEqual([{ state: "skipped", reason: "Real calls are switched off" }]);
  expect((await call("/usage")).body.emails).toMatchObject({ allowed: 0, limit: 0 });
  // The owner's limit can only lower the plan's.
  await limits({ calls: 5000 });
  expect((await call("/usage")).body.calls.allowed).toBe(PLANS.PILOT.calls);
  expect((await limits({ calls: -1 })).status).toBe(400);
});

it("the demo business can practise a plan; a report counts once; bills stay whatever happens to it", async () => {
  const before = (await call("/receivables")).body;
  expect((await call("/usage/plan", { plan: "GROWTH", price: 1 })).body.message).toContain("changed since you opened");
  expect((await call("/usage/plan", { plan: "GROWTH", price: PLANS.GROWTH.price })).status).toBe(200);
  expect((await call("/usage")).body).toMatchObject({ plan: "PILOT", pending: "GROWTH", next: { amount: 1499 } });
  await call("/usage/practice", { result: "paid" });
  expect((await call("/usage")).body).toMatchObject({ plan: "GROWTH", until: "2027-01-17", calls: { allowed: 150 }, events: [{ kind: "paid", amount: 1499 }] });

  const renewal = paid("GROWTH", "2027-01-17");
  expect([await recordPlanEvent(db, demo, "evt_1", renewal, at), await recordPlanEvent(db, demo, "evt_1", renewal, at)]).toEqual([true, false]);
  await recordPlanEvent(db, demo, "evt_2", renewal, at); // the same month under another id
  expect(await getUsage(db, demo, at)).toMatchObject({ until: "2027-02-17", events: [{}, {}] });

  await call("/usage/practice", { result: "failed" });
  expect(await getUsage(db, demo, new Date("2027-02-20T12:00:00+05:30"))).toMatchObject({ plan: "GROWTH", late: true, failed: true });
  expect(await getUsage(db, demo, new Date("2027-02-25T12:00:00+05:30"))).toMatchObject({ plan: "PILOT", next: null });
  expect((await call("/receivables")).body).toEqual(before);
  expect((await call("/payments")).status).toBe(200);
});

it("a real business is never offered a charge", async () => {
  expect((await call("/usage/plan", { plan: "STARTER", price: 499 }, 1)).body.message).toBe("Plans are not on sale yet. Nothing is charged.");
  expect((await call("/usage/practice", { result: "paid" }, 1)).status).toBe(409);
  expect((await call("/usage", undefined, 1)).body).toMatchObject({ plan: "PILOT", next: null, practice: false });
});
