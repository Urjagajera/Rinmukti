import { PGlite } from "@electric-sql/pglite";
import { it, expect } from "vitest";
import { DEMO_SELLER } from "@rinmukti/seed";
import { compareCash } from "@rinmukti/core";
import {
  fromPglite,
  migrate,
  upsertSeller,
  saveCashBalance,
  getCashView,
  proposePlan,
  reviewPlan,
  makePromise,
  getOwnerOverview,
  createInvoicePaymentLink,
  mockGateway,
  simulateMockPayment,
  reportDispute,
} from "../src";

it("reconciles one promise, four installments, a confirmed payment and a dispute without duplicate income", async () => {
  const db = fromPglite(new PGlite());
  try {
    await migrate(db);
    const seller = await upsertSeller(db, DEMO_SELLER);
    const other = await upsertSeller(db, {
      ...DEMO_SELLER,
      code: "OTHER",
      udyamNumber: "UDYAM-DEMO-0000002",
      gstin: undefined,
    });
    const today = "2026-12-22",
      now = new Date(today + "T11:00:00+05:30");
    const token = "cash-plan-buyer";
    const buyer = (
      await db.query<{ id: number }>(
        "insert into buyers(seller_id,buyer_code,name,pay_token) values($1,'OM','Om',$2) returning id::int",
        [seller, token],
      )
    ).rows[0]!.id;
    const add = async (number: string, amount: number) =>
      (
        await db.query<{ id: number }>(
          `insert into invoices(seller_id,buyer_id,invoice_number,invoice_date,acceptance_date,due_date,amount,expected_pay_date,late_band)
    values ($1,$2,$3,'2026-12-01','2026-12-01','2026-12-22',$4,'2026-12-28','LOW') returning id::int`,
          [seller, buyer, number, amount],
        )
      ).rows[0]!.id;
    const invoice = await add("A", 200000),
      single = await add("B", 25000);
    const read = () => getCashView(db, seller, today);
    expect((await read()).forecast).toBeNull();
    await saveCashBalance(db, seller, 10000, today, "test", now);
    await saveCashBalance(db, other, 100, today, "test", now);
    await makePromise(db, token, [single], "2026-12-24", now);
    const plan = await proposePlan(
      db,
      token,
      invoice,
      ["2026-12-25", "2027-01-02", "2027-01-10", "2027-02-01"],
      ["", "", "", ""],
      now,
    );
    expect((await read()).comparison!.receipts).toHaveLength(2);
    await reviewPlan(db, seller, plan.id, true, "", now);
    const before = (await read()).comparison!;
    expect(before.receipts.map((r) => [r.source, r.amount, r.date])).toEqual([
      ["Promise", 25000, "2026-12-24"],
      ["Installment", 50000, "2026-12-25"],
      ["Installment", 50000, "2027-01-02"],
      ["Installment", 50000, "2027-01-10"],
    ]);
    expect((await getOwnerOverview(db, seller, today)).summary.expectedSoon).toBe(175000);
    expect((await getOwnerOverview(db, seller, today)).expectedByWeek[0]?.amount).toBe(75000);
    const gateway = mockGateway({ publicBaseUrl: "http://test" });
    const link = await createInvoicePaymentLink(db, gateway, token, [invoice], now, {
      plan: plan.id,
      step: 0,
      remaining: 5000000,
    });
    await simulateMockPayment(db, gateway, link.shortUrl.split("/").at(-1)!, now);
    const after = (await read()).comparison!;
    expect(after.startBalance).toBe(60000);
    expect(after.received30).toBe(50000);
    expect(after.receipts.map((r) => r.date)).toEqual(["2026-12-24", "2027-01-02", "2027-01-10"]);
    expect(compareCash(after, 30, { kind: "all" }).delayed.end).toBe(60000);
    expect(compareCash(after, 0, { kind: "all" }).expected.end).toBe(185000);
    expect((await getCashView(db, other, today)).comparison).toMatchObject({
      receipts: [],
      received30: 0,
      startBalance: 100,
    });
    await reportDispute(db, token, invoice, "Goods not received", "Missing delivery", now);
    expect((await read()).comparison!.receipts.map((r) => r.invoice)).toEqual(["B"]);
  } finally {
    await db.close();
  }
});
