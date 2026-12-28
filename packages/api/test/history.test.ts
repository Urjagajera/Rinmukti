import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { describeHistory, historyActor, HISTORY_LINES, historyLine } from "@rinmukti/core";
import { appendAudit, fromPglite, ingestInvoiceCsv, migrate, mockGateway, setOwnerPin, upsertSeller, type Db } from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src";

// M82: the owner reads the log of their own business, and only that.
let db: Db;
let app: ReturnType<typeof createApp>;
const ids: Record<string, number> = {};
const tokens: Record<string, string> = {};
const get = async (who: string, path: string) => app.request(`/api/owner${path}`, { headers: { authorization: `Bearer ${tokens[who]}` } });
const list = async (who: string, q = "") => (await (await get(who, `/history?${q}`)).json()) as { items: any[]; more: boolean };

beforeAll(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  app = createApp({ db, authSecret: new TextEncoder().encode("x".repeat(32)), gateway: mockGateway({ publicBaseUrl: "http://test" }), now: () => new Date("2026-12-24T11:00:00+05:30") });
  for (const code of ["ONE", "TWO"]) {
    ids[code] = await upsertSeller(db, { ...DEMO_SELLER, code, udyamNumber: null });
    await setOwnerPin(db, ids[code]!, "2468", "Owner");
    await ingestInvoiceCsv(db, ids[code]!, `${code}.csv`, `invoice_number,buyer_code,buyer_name,buyer_phone,buyer_language,buyer_city,invoice_date,due_date,amount,amount_paid,paid_on\n${code}-1,B1,Buyer of ${code},+919876543210,en,Surat,2026-11-01,2026-12-01,1000,0,\n`, "2026-12-24");
    tokens[code] = ((await (await app.request("/api/owner/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, pin: "2468" }) })).json()) as any).token;
  }
  const bill = (await db.query<{ id: number }>("select id::int from invoices where seller_id = $1", [ids.ONE])).rows[0]!.id;
  const buyer = (await db.query<{ id: number }>("select id::int from buyers where seller_id = $1", [ids.ONE])).rows[0]!.id;
  const add = (action: string, entityType: string, entityId: number, payload: unknown, at: string, actor = "owner:ONE") => db.transaction((tx) => appendAudit(tx, { actor, action, entityType, entityId, payload, at: new Date(at) }));
  await add("invoice.corrected", "invoice", bill, { before: { amount: 1000, invoiceDate: "2026-11-01", dueDate: "2026-12-01" }, after: { amount: 1200.5, invoiceDate: "2026-11-01", dueDate: "2026-12-05" }, reason: "Typing error, see https://secret.example/x" }, "2026-12-20T18:29:00Z", "member:7 Asha Rao");
  await add("invoice_payment.confirmed", "buyer", buyer, { amountPaise: 50_000, receiptNo: "R-9", gatewayPaymentId: "pay_hidden" }, "2026-12-20T18:31:00Z", "gateway:razorpay");
  await add("plan.paid", "seller", ids.ONE!, { plan: "x" }, "2026-12-22T06:00:00Z", "system:plans");
  await add("brand.new", "seller", ids.ONE!, {}, "2026-12-22T07:00:00Z");
});
afterAll(() => db.close());

it("shows a business its own entries, newest first, in plain words", async () => {
  const { items } = await list("ONE");
  expect(items.map((i) => i.seq)).toEqual([...items.map((i) => i.seq)].sort((a, b) => b - a));
  expect(items[0].text.en.text).toBe("Other change (brand.new)");
  const fixed = items.find((i) => i.text.en.text === "Bill corrected");
  expect(fixed).toMatchObject({ who: { kind: "member", name: "Asha Rao" }, buyerName: "Buyer of ONE", invoiceNumber: "ONE1", group: "bills" });
  expect(fixed.text.en.detail).toBe("Amount: ₹1,000 → ₹1,200.5. Due date: 1 Dec 2026 → 5 Dec 2026. Typing error, see [link removed]");
  expect(items.some((i) => i.text.en.text === "Online payment of ₹500 received, receipt R-9" && i.buyerName === "Buyer of ONE")).toBe(true);
  const all = JSON.stringify([items, (await list("TWO")).items]);
  expect(all).not.toContain("pay_hidden");
  expect(JSON.stringify(items)).not.toContain("TWO");
  expect(JSON.stringify((await list("TWO")).items)).not.toContain("ONE");
});

it("filters by kind, words and Indian days, and pages without a gap", async () => {
  const names = async (q: string) => (await list("ONE", q)).items.map((i) => i.text.en.text);
  expect(await names("group=payments")).toEqual(["Online payment of ₹500 received, receipt R-9"]);
  expect(await names("group=agreements")).toEqual([]);
  expect(await names("group=account")).toContain("Rinmukti plan updated (practice, no money taken)");
  expect(await names("q=asha")).toEqual(["Bill corrected"]);
  expect(await names("q=one1")).toEqual(["Bill corrected"]);
  expect(await names("from=2026-12-20&to=2026-12-20")).toEqual(["Bill corrected"]); // 23:59 in India
  expect(await names("from=2026-12-21&to=2026-12-21")).toEqual(["Online payment of ₹500 received, receipt R-9"]); // 00:01 the next day
  const all = (await list("ONE")).items.map((i) => i.seq);
  expect((await list("ONE", `before=${all[1]}`)).items.map((i) => i.seq)).toEqual(all.slice(2));
  expect((await get("ONE", "/history?group=nope")).status).toBe(400);
});

it("downloads the same entries as a file", async () => {
  const r = await get("ONE", "/history/csv?q=asha");
  expect(r.headers.get("content-disposition")).toMatch(/change-history-2026-12-24\.csv/);
  const text = await r.text();
  expect(text.trim().split("\r\n")).toHaveLength(2);
  expect(text).toContain("2026-12-20 23:59:00,Team 7 Asha Rao,Bill corrected");
});

it("the menu numbers equal the ones on Today and the notifications page", async () => {
  const [menu, today, notices] = await Promise.all(["/menu", "/overview", "/notices"].map(async (p) => (await (await get("ONE", p)).json()) as any));
  expect(menu).toEqual({ calls: today.openTasks, disputes: today.openDisputes, unread: notices.unread, buyerChanges: 0, paymentProofs: 0 });
});

it("every kind of entry the code writes has a sentence in three languages", () => {
  const missing = new Set<string>();
  let checked = 0;
  for (const dir of ["db", "api"]) for (const file of readdirSync(new URL(`../../${dir}/src`, import.meta.url), { recursive: true }) as string[]) {
    if (!file.endsWith(".ts")) continue;
    const source = readFileSync(new URL(`../../${dir}/src/${file}`, import.meta.url), "utf8");
    for (const [, part] of source.matchAll(/appendAudit\(([\s\S]{0,260}?)entityType/g)) for (const [, action] of part!.matchAll(/"([a-z_]+\.[a-z_]+|voice_[a-z]+)"/g)) {
      checked++;
      if (historyLine(action!)[1].startsWith("Other")) missing.add(action!);
    }
  }
  expect([...missing]).toEqual([]);
  expect(checked).toBeGreaterThan(45);
  for (const [action, [, en, hi, gu]] of Object.entries(HISTORY_LINES)) {
    const slots = (s: string) => [...s.matchAll(/\{\w+\}/g)].map(String).sort();
    expect([action, slots(hi), slots(gu)]).toEqual([action, slots(en), slots(en)]);
    expect([action, /[\u0900-\u097F]/.test(hi), /[\u0A80-\u0AFF]/.test(gu)]).toEqual([action, true, true]);
    expect(describeHistory(action, {}, "en").text).not.toMatch(/undefined|NaN|\{/);
  }
});

it("a chosen name cannot pass for the owner or the system", async () => {
  expect(historyActor("member:7 Owner")).toEqual({ kind: "member", name: "Owner", id: 7 });
  for (const name of ["A\u2028B", "A\nB", " "]) expect(historyActor(`member:7 ${name}`).kind).toBe("member");
  expect(historyActor("member:")).toEqual({ kind: "member", name: null, id: null });
  expect(historyActor("someone").kind).toBe("unknown");
  for (const a of ["system:plans", "scheduler", "operator:test-call", "demo"]) expect(historyActor(a).kind).toBe("system");
  const add = async (name: string, phone: string) => (await app.request("/api/owner/team", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tokens.ONE}` }, body: JSON.stringify({ name, phone, role: "VIEWER", pin: "482913" }) })).status;
  expect(await add("Asha\u2028Rao", "9876500011")).toBe(400);
  expect(await add("Asha\u202eRao", "9876500011")).toBe(400);
  expect(await add("\u0915\u094d\u200d\u0937 Rao", "9876500012")).toBeLessThan(300);
});
