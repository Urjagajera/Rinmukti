import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { beforeEach, afterEach, it, expect } from "vitest";
import {
  fromPglite,
  migrate,
  upsertSeller,
  setOwnerPin,
  ingestInvoiceCsv,
  mockGateway,
  whatsappTurn,
  verifyAuditLog,
  type Db,
} from "@rinmukti/db";
import { DEMO_SELLER, generateInvoices, invoicesToCsv } from "@rinmukti/seed";

import { createApp } from "../src";
const day = "2026-12-17",
  now = new Date(day + "T11:00:00+05:30");
let db: Db, seller: number, buyer: number, invoice: number, app: ReturnType<typeof createApp>, auth: string;
const url = "/api/owner/whatsapp";
const post = (body: object) =>
  app.request(url, {
    method: "POST",
    headers: { authorization: auth, "content-type": "application/json" },
    body: JSON.stringify({ invoice, buyer, event: randomUUID(), language: "en", ...body }),
  });
const say = (text: string, extra = {}) => post({ action: "message", text, ...extra });
const read = async () =>
  (await (await app.request(url + "?invoice=" + invoice, { headers: { authorization: auth } })).json()) as {
    thread: {
      id: number;
      reply: string;
      proposed: string | null;
      link: string | null;
      waiting: boolean;
      answer: string | null;
    }[];
  };
const last = async () => (await read()).thread.at(-1)!;
beforeEach(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  seller = await upsertSeller(db, DEMO_SELLER);
  await setOwnerPin(db, seller, "2468", "Owner");
  await ingestInvoiceCsv(db, seller, "bills.csv", invoicesToCsv(generateInvoices(12, 42, day).rows), day);
  const row = (
    await db.query<{ id: number; buyer_id: number }>(
      "select id,buyer_id from invoices where status='open' order by due_date limit 1",
    )
  ).rows[0]!;
  invoice = Number(row.id);
  buyer = Number(row.buyer_id);
  await db.query("update buyers set whatsapp_opt_in=true, opted_out_at=null where id=$1", [buyer]);
  app = createApp({
    db,
    authSecret: new TextEncoder().encode("x".repeat(32)),
    gateway: mockGateway({ publicBaseUrl: "http://test" }),
    publicBaseUrl: "http://test",
    now: () => now,
  });
  const res = await app.request("/api/owner/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: DEMO_SELLER.code, pin: "2468" }),
  });
  auth = "Bearer " + ((await res.json()) as { token: string }).token;
});
afterEach(async () => {
  await db.close();
});

it("creates a scoped buyer link and commits one M16 promise only after confirmation", async () => {
  expect((await app.request(url)).status).toBe(401);
  await expect(
    whatsappTurn(
      db,
      seller + 1,
      { action: "message", event: randomUUID(), language: "en", invoice, buyer, text: "Balance" },
      now,
    ),
  ).rejects.toThrow();
  expect((await say("Send payment link")).status).toBe(200);
  const link = (await last()).link!;
  expect(link).toMatch(/^http:\/\/test\/b\//);
  expect((await app.request(new URL(link).pathname)).status).toBe(200);
  const event = randomUUID();
  await say("I will pay tomorrow", { event });
  await say("I will pay tomorrow", { event });
  expect((await read()).thread.length).toBe(2);
  const t = await last();
  expect(t.proposed).toBe("2026-12-18");
  expect((await db.query("select * from invoice_promises")).rows.length).toBe(0);
  const confirm = { action: "confirm", exchange: t.id, event: randomUUID() };
  expect((await post(confirm)).status).toBe(200);
  expect((await post(confirm)).status).toBe(200);
  expect((await post({ ...confirm, event: randomUUID() })).status).toBe(409);
  expect((await db.query("select promised_on::text from invoice_promises")).rows).toEqual([
    { promised_on: "2026-12-18" },
  ]);
  expect((await read()).thread.length).toBe(3);
  expect((await verifyAuditLog(db)).ok).toBe(true);
});

it("honors STOP even without prior consent and suppresses historic links", async () => {
  await say("Installments");
  expect((await last()).link).toBeTruthy();
  await db.query("update buyers set whatsapp_opt_in=false where id=$1", [buyer]);
  expect((await say("balance")).status).toBe(409);
  expect((await say("STOP")).status).toBe(200);
  expect((await say("Send payment link")).status).toBe(409);
  expect((await read()).thread[0]?.link).toBeNull();
  expect(
    (await db.query("select opted_out_at is not null as stopped from buyers where id=$1", [buyer])).rows[0]?.stopped,
  ).toBe(true);
});

it("keeps claims unconfirmed, handles owner replies and rejects stale promise dates", async () => {
  await say("पैसे भेज दिए", { language: "hi" });
  const t = await last();
  expect(t.waiting).toBe(true);
  expect(t.reply).toContain("जाँच");
  expect((await db.query("select status from invoices where id=$1", [invoice])).rows[0]?.status).toBe("open");
  const answer = { action: "answer", exchange: t.id, text: "Checking the receipt" };
  expect((await post(answer)).status).toBe(200);
  expect((await last()).answer).toBe(answer.text);
  expect((await post(answer)).status).toBe(409);
  await say("કાલે પૈસા આપીશ", { language: "gu" });
  const proposal = await last();
  expect(proposal.reply).toContain("પુષ્ટિ");
  await db.query("update invoices set amount_paid=1 where id=$1", [invoice]);
  expect((await post({ action: "confirm", exchange: proposal.id })).status).toBe(409);
  await say("pay on 2026-12-32");
  expect((await last()).proposed).toBeNull();
  await say("pay on 2026-12-21");
  expect((await last()).proposed).toBe("2026-12-21");
  await say("Wrong invoice");
  expect((await last()).waiting).toBe(true);
});
