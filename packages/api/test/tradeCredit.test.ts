/** M95 to M100: should I sell to this buyer on credit? The steps of docs/trade-credit-walkthrough.md, on made-up records. */
import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  dispatchReminders, fromPglite, getNotices, memoryOutbox, migrate, mockGateway, refreshAllReviews, refreshReviews, setOwnerPin, upsertSeller, verifyAuditLog, type BuyerPassport, type Db,
} from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src";
import { buildTradeStory, TRADE_LOGIN } from "../src/tradeStory";

const START = new Date("2027-01-04T10:30:00+05:30");
let clock = START, db: Db, app: ReturnType<typeof createApp>, story: Awaited<ReturnType<typeof buildTradeStory>>, n = 0;
const tokens: Record<string, string> = {};
/** Moves the clock. A sign-in lasts hours, so the owner signs in again. */
const later = async (days: number) => { clock = new Date(START.getTime() + days * 86_400_000); tokens.OWNER = (await ok("login", { code: TRADE_LOGIN.code, pin: "2468" })).token; };
const call = async (path: string, body?: object, who = "OWNER") => {
  const r = await app.request(`/api/owner/${path}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${tokens[who]}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as any, headers: r.headers };
};
const ok = async (path: string, body?: object, who?: string) => { const r = await call(path, body, who); expect(r.status, `${path} ${JSON.stringify(r.body)}`).toBeLessThan(300); return r.body; };
const passport = (code: string): Promise<BuyerPassport> => ok(`buyers/${code}/passport`);
const waiting = async (code: string) => (await passport(code)).reviews.filter((r) => r.state === "open" || r.state === "reviewing").map((r) => r.reason).sort();
const notices = async (who?: string) => ((await ok("notices", undefined, who)).items as any[]).filter((i) => i.kind === "review");
const bill = async (number: string) => (await db.query<{ id: number; paid: number; status: string }>("select id::int, amount_paid::float8 as paid, status::text from invoices where invoice_number = $1", [number])).rows[0]!;
const proof = async (reference: string, amount: string, numbers: string[], link = story.buyerPage) => {
  const f = new FormData();
  for (const b of numbers) f.append("invoice", String((await bill(b)).id));
  for (const [k, v] of Object.entries({ amount, date: story.day(-1), method: "bank", reference })) f.append(k, v);
  f.append("file", new File([new Uint8Array(Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from(`picture ${++n}`)]))], "a.png"));
  expect((await app.request(link + "/proof", { method: "POST", body: f })).status).toBe(303);
};

beforeEach(async () => {
  clock = START;
  db = fromPglite(new PGlite());
  await migrate(db);
  story = await buildTradeStory(db, START);
  const other = await upsertSeller(db, { ...DEMO_SELLER, code: "OTHER", udyamNumber: null });
  await setOwnerPin(db, other, "2468", "Other Owner");
  app = createApp({ db, authSecret: new TextEncoder().encode("x".repeat(32)), gateway: mockGateway({ publicBaseUrl: "http://test" }), publicBaseUrl: "http://test", now: () => clock });
  for (const [who, code] of [["OWNER", TRADE_LOGIN.code], ["OTHER", "OTHER"]] as const) tokens[who] = (await ok("login", { code, pin: "2468" })).token;
}, 60_000);
afterEach(() => db.close());

const join = async (role: string, phone: string) => {
  const { id } = await ok("team", { name: "Asha Person", phone, role, pin: "482913" });
  tokens[role] = (await ok("login", { code: TRADE_LOGIN.code, pin: "482913", phone })).token;
  tokens[role] = (await ok("me/pin", { current: "482913", next: "739104" }, role)).token;
  return id as number;
};

it("1. a buyer known only by name: nothing is assumed, and an edit makes an older check old", async () => {
  const { code } = await ok("buyers", { name: "Asha Stores" });
  let p = await passport(code);
  expect(p).toMatchObject({ standing: { state: "unchecked" }, reliability: { bills: 0, settled: 0, onTime: 0, typicalLate: null, trend: null, promises: { settled: 0 } }, reviews: [], terms: { room: "unknown", limit: null, available: null } });

  // Fictional tax details that differ, then corrected.
  await ok(`buyers/${code}/details`, { gstin: "24ABCDE1234F1Z5" });
  p = await passport(code);
  await ok(`buyers/${code}/identity`, { source: "comparison", version: p.identity.version, pan: "ABCDE1234G" });
  expect((await passport(code)).standing.state).toBe("differs");
  expect(await waiting(code)).toEqual(["identity_mismatch"]);
  await ok(`buyers/${code}/details`, { gstin: "24ABCDE1234G1Z5" });
  p = await passport(code);
  expect(p.standing.state).toBe("outdated");
  expect(p.reviews.map((r) => [r.reason, r.state, r.reviewer])).toEqual([["recheck", "open", null], ["identity_mismatch", "resolved", "rinmukti"]]);
  await ok(`buyers/${code}/identity`, { source: "gst", version: p.identity.version, outcome: "unavailable" });
  expect((await passport(code)).standing.state).toBe("unavailable"); // not a mismatch
  await ok(`buyers/${code}/identity`, { source: "comparison", version: p.identity.version, pan: "ABCDE1234G" });
  expect((await passport(code)).standing.state).toBe("compared");
  expect(await waiting(code)).toEqual([]);
  // The number that was typed is nowhere.
  expect(JSON.stringify([(await db.query("select * from buyer_identity_checks")).rows, (await db.query("select * from buyer_reviews")).rows, (await db.query("select payload from audit_log")).rows])).not.toContain("ABCDE1234G");
});

it("2. an established buyer: three of eight dates kept, a changed contact to confirm, and nobody accused", async () => {
  const p = await passport("OM");
  expect(p.reliability).toMatchObject({ bills: 9, settled: 8, onTime: 0, typicalLate: 8, outstanding: 1_80_000_00, disputed: 0, promises: { settled: 8, kept: 3, missed: 5, unpaid: 0 }, promisedDates: 0 });
  expect(p.reliability.records[0]).toMatchObject({ number: "OT8", late: 8 });
  expect(p.reviews.map((r) => r.reason).sort()).toEqual(["contact_then_order", "missed_dates"]);
  const order = p.reviews.find((r) => r.reason === "contact_then_order")!;
  expect(order.facts).toEqual({ billId: (await bill("OT9")).id, bill: "OT9", paise: 1_80_000_00, usualPaise: 60_000_00, on: story.day(-10) });
  expect(JSON.stringify(p)).not.toMatch(/fraud|blacklist|trust ?score/i);
  // An ordinary edit alone is nothing.
  expect(await passport("NEEL")).toMatchObject({ reviews: [], reliability: { settled: 6, onTime: 6, typicalLate: null, trend: { direction: "steady" } } });

  // The owner says why it is fine. It stays answered, with the reason, however often this runs.
  expect((await call(`reviews/${order.id}`, { from: "open", to: "dismissed" })).status).toBe(409);
  await ok(`reviews/${order.id}`, { from: "open", to: "reviewing" });
  await ok(`reviews/${order.id}`, { from: "reviewing", to: "dismissed", note: "Called the old number. Same owner, wedding season order." });
  expect((await call(`reviews/${order.id}`, { from: "reviewing", to: "resolved", note: "Late answer" })).status).toBe(409);
  await Promise.all([1, 2, 3].map(() => refreshReviews(db, story.seller, clock)));
  expect(await waiting("OM")).toEqual(["missed_dates"]);
  expect((await passport("OM")).reviews.find((r) => r.id === order.id)).toMatchObject({ state: "dismissed", note: "Called the old number. Same owner, wedding season order." });
  // Another business neither sees nor answers it.
  expect((await call("buyers/OM/passport", undefined, "OTHER")).status).toBe(404);
  expect((await call(`reviews/${order.id}`, { from: "dismissed", to: "open" }, "OTHER")).status).toBe(404);
  expect((await db.query("select payload from audit_log where action = 'buyer.reviewed'")).rows).toHaveLength(2);
  expect(JSON.stringify((await db.query("select payload from audit_log where action = 'buyer.reviewed'")).rows)).not.toContain("wedding");
  expect((await verifyAuditLog(db)).ok).toBe(true);
});

it("3. the order: ₹80,000 first, because the limit needs more than the cash does, and nothing is saved", async () => {
  const everything = async () => JSON.stringify(await Promise.all(["invoices", "invoice_payments", "buyers", "audit_log", "reminder_messages", "buyer_reviews"].map(async (t) => (await db.query(`select count(*)::int as n from ${t}`)).rows)));
  expect((await passport("OM")).terms).toEqual({ room: "open", limit: 2_00_000_00, available: 20_000_00, outstanding: 1_80_000_00, own: true });
  const before = await everything(), ask = (more = {}) => ok(`credit/OM/order?${new URLSearchParams({ ...story.order, ...more })}`);
  const o = await ask();
  expect(o).toMatchObject({ verdict: "ask", cashNeed: 40_000_00, limit: { gross: 2_80_000_00, need: 80_000_00, already: 0 }, ask: { paise: 80_000_00, on: story.day(3), result: { gap: 0 } }, none: { gap: 0 } });
  // It must clear before the goods are paid for. ₹40,000 covers the cash but not the limit; the rest arriving late is shown too.
  expect(o.ask.on < story.order.costOn).toBe(true);
  expect(await ask({ advance: "40000" })).toMatchObject({ offer: { gap: 0 }, limit: { over: 40_000_00 }, verdict: "ask" });
  expect(o.lateOn > story.order.restOn).toBe(true);
  expect((await ask({ advance: "80000", advanceOn: story.day(6) })).offer.gap).toBe(40_000_00); // the advance itself two days after the goods
  expect(await everything()).toBe(before);

  // Unknown, nothing left and over already are three different answers.
  const room = async () => (await passport("OM")).terms.room;
  await ok("credit/OM", { limitPaise: 1_80_000_00 }); expect(await room()).toBe("advance");
  await ok("credit/OM", { limitPaise: 1_00_000_00 }); expect(await room()).toBe("over");
});

it("4. a typed bill is a warning before its date and a fact after it, and opting out stops contact, not the debt", async () => {
  await ok("bills", { submission: "0b0a3c1e-1111-4222-8333-444455556666", buyerCode: "OM", number: "OT-10", invoiceDate: story.day(0), dueDate: story.day(10), amount: "50000" });
  const item = async () => ((await ok("receivables?buyer=OM")).items as any[]).find((i) => i.invoiceNumber === "OT10" || i.invoiceNumber === "OT-10");
  const before = await item();
  expect(before).toMatchObject({ daysToDue: 10, outstanding: 50_000 });
  expect(before.band).not.toBe("LOW");
  expect(before.reasons.length).toBeGreaterThan(0);
  await later(11);
  expect((await item()).daysToDue).toBe(-1); // today is after the due date and money is still owed: no model decides this
  expect((await ok("overview")).summary.overdue).toBe(50_000);

  const sent = async () => (await db.query("select 1 from reminder_messages m join buyers b on b.id = m.buyer_id where b.buyer_code = 'OM'")).rows.length;
  await ok("buyers/OM/contact", { optedOut: true });
  await dispatchReminders(db, story.seller, clock, memoryOutbox(), { baseUrl: "http://test" });
  expect(await sent()).toBe(0);
  expect(JSON.stringify((await db.query("select payload from audit_log where action = 'reminder.blocked'")).rows)).toMatch(/opt/i); // one was due, and this is why it stayed
  expect((await passport("OM")).reliability).toMatchObject({ outstanding: 2_30_000_00, overdue: 50_000_00 });
  await ok("buyers/OM/contact", { optedOut: false });
  await later(21); // the next step of the plan
  await dispatchReminders(db, story.seller, clock, memoryOutbox(), { baseUrl: "http://test" });
  expect(await sent()).toBeGreaterThan(0);
});

it("5. a proof of payment counts once, and the same reference twice is a question", async () => {
  await proof("UTR900001", "50,000", ["OT9"]);
  expect(await waiting("OM")).toEqual(["contact_then_order", "missed_dates"]); // fresh: nothing to ask yet
  await later(3);
  expect(await waiting("OM")).toContain("unmatched_proof");
  const [p] = (await ok("payment-proofs")).proofs;
  const facts = { method: "bank", amount: "50000", paidOn: p.paidOn, reference: p.reference, received: true };
  await ok(`payment-proofs/${p.id}/verify`, facts);
  expect((await call(`payment-proofs/${p.id}/verify`, facts)).status).toBe(409);
  expect(await bill("OT9")).toMatchObject({ paid: 50_000, status: "part_paid" });
  let now = await passport("OM");
  expect(now.reliability.outstanding).toBe(1_30_000_00);
  expect(now.reviews.find((r) => r.reason === "unmatched_proof")).toMatchObject({ state: "resolved", reviewer: "rinmukti" });

  // The same reference again: to be compared, never refused or moved by itself.
  await proof("UTR900001", "40,000", ["OT9"]);
  expect(await waiting("OM")).toContain("reused_reference");
  expect(await bill("OT9")).toMatchObject({ paid: 50_000 });
  expect((await db.query("select state from payment_proofs order by id desc limit 1")).rows).toEqual([{ state: "waiting" }]);
  // A payment that is taken back is unpaid again everywhere.
  const { id } = (await db.query<{ id: number }>("select id::int from offline_payments order by id desc limit 1")).rows[0]!;
  await ok(`payments/${id}/undo`, { reason: "Cheque returned" });
  now = await passport("OM");
  expect(now.reliability).toMatchObject({ outstanding: 1_80_000_00, settled: 8 });
  expect((await verifyAuditLog(db)).ok).toBe(true);
});

it("6. only owners see any of it: not the team, the buyer, the assistant, the download or another business", async () => {
  for (const [i, role] of ["ACCOUNTANT", "COLLECTIONS", "VIEWER"].entries()) await join(role, `987650000${i}`);
  const second = await join("OWNER", "9876500009"); // signs in as the second owner from here
  await refreshAllReviews(db, clock);
  const [first] = await notices();
  expect((await notices()).map((x) => x.reason).sort()).toEqual(["contact_then_order", "missed_dates"]);
  for (const role of ["ACCOUNTANT", "COLLECTIONS", "VIEWER"]) {
    expect((await call("buyers/OM/passport", undefined, role)).status).toBe(403);
    expect((await call(`reviews/${first.key.split(":")[1]}`, { from: "open", to: "reviewing" }, role)).status).toBe(403);
    expect(await notices(role)).toEqual([]);
    const all = await ok("notices", undefined, role);
    expect((await ok("menu", undefined, role)).unread).toBe(all.unread);
    // Neither can they mark one as read, which would show that it exists.
    await ok("notices/read", { keys: [first.key], read: true }, role);
  }
  expect((await db.query("select 1 from notice_reads")).rows).toHaveLength(0);
  expect(await notices("OTHER")).toEqual([]);
  // Read by one owner, still new for the other. A role taken away, or a person removed, counts at once.
  await ok("notices/read", { keys: [first.key], read: true });
  expect((await notices()).filter((x) => x.read)).toHaveLength(1);
  expect((await getNotices(db, story.seller, story.day(0), 0)).items.filter((x) => x.kind === "review" && x.read)).toHaveLength(0);
  await db.query("update members set role = 'VIEWER' where id = $1", [second]);
  expect((await getNotices(db, story.seller, story.day(0), second)).items.filter((x) => x.kind === "review")).toEqual([]);
  await db.query("update members set role = 'OWNER', removed_at = now() where id = $1", [second]);
  expect((await getNotices(db, story.seller, story.day(0), second)).items.filter((x) => x.kind === "review")).toEqual([]);

  tokens.OWNER = (await ok("login", { code: TRADE_LOGIN.code, pin: "2468" })).token;
  const secret = /contact_then_order|missed_dates|identityVersion|buyer_reviews/;
  expect(JSON.stringify(await ok("buyers/OM"))).not.toMatch(secret);
  expect(JSON.stringify(await ok("ask", { question: "Tell me about Om Textiles" }))).not.toMatch(secret);
  expect(await (await app.request(story.buyerPage)).text()).not.toMatch(secret);
  expect(JSON.stringify((await db.query("select body from reminder_messages")).rows)).not.toMatch(secret);
  expect((await call("buyers/OM/passport")).headers.get("cache-control")).toContain("no-store");
});

it("M99: one notice for each new matter, and an answered one leaves the list", async () => {
  await Promise.all([1, 2, 3, 4].map(() => refreshAllReviews(db, clock)));
  expect(await notices()).toHaveLength(2);
  const missed = (await notices()).find((x) => x.reason === "missed_dates")!;
  await ok(`reviews/${missed.key.split(":")[1]}`, { from: "open", to: "resolved", note: "Agreed on an advance from now on." });
  await later(1);
  await refreshAllReviews(db, clock);
  expect((await notices()).map((x) => x.reason)).toEqual(["contact_then_order"]);
  // One business that cannot be read does not hold up the others, and the next run catches up.
  await db.query("delete from buyer_reviews");
  let calls = 0;
  const shaky: Db = { ...db, transaction: (fn) => (++calls === 1 ? Promise.reject(new Error("lost")) : db.transaction(fn)) };
  expect(await refreshAllReviews(shaky, clock)).toBe(1);
  await refreshAllReviews(db, clock);
  expect((await notices()).map((x) => x.reason).sort()).toEqual(["contact_then_order", "missed_dates"]);
});
