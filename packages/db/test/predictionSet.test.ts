import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";
import { replayPredictions, summarisePredictions } from "@rinmukti/core";
import { DEMO_SELLER, EVALUATION, evaluationSet, generateInvoices, invoicesToCsv, REPLAY_SETTINGS } from "@rinmukti/seed";
import { fromPglite, getPredictionCheck, ingestInvoiceCsv, migrate, upsertSeller } from "../src";

const { asOf, buyersEach, firstSeed } = EVALUATION;
const set = evaluationSet();

it("M74: the report and the owner's page judge the same bills the same way", async () => {
  const db = fromPglite(new PGlite());
  await migrate(db);
  const seller = await upsertSeller(db, DEMO_SELLER);
  await ingestInvoiceCsv(db, seller, "a.csv", invoicesToCsv(generateInvoices(buyersEach, firstSeed, asOf).rows), asOf);
  const page = await getPredictionCheck(db, seller, asOf);
  expect(page.summary).toEqual(summarisePredictions(set[0]!.checked, REPLAY_SETTINGS.latePay.graceDays));
  expect(page.summary.bills).toBeGreaterThan(200);
  await db.close();
}, 60_000);

it("never lets a later payment into an earlier prediction, on any bill of a whole business", () => {
  const { bills, checked } = set[1]!;
  expect(checked.length).toBeGreaterThan(200);
  for (const c of checked) {
    // The books as they stood that morning: later bills are gone, and payments from that day on have not happened.
    const then = bills.filter((b) => b.id === c.id || b.invoiceDate < c.checkedOn).map((b) => {
      const paid = b.paidOn !== null && b.paidOn < c.checkedOn;
      return { ...b, status: paid ? "paid" : "open", paidOn: paid ? b.paidOn : null, payments: b.payments.filter((p) => p.on < c.checkedOn) };
    });
    const again = replayPredictions(then, [], [], REPLAY_SETTINGS, asOf).checked.find((x) => x.id === c.id)!;
    expect([again.score, again.band, again.expectedDaysLate, again.lastTimeDaysLate]).toEqual([c.score, c.band, c.expectedDaysLate, c.lastTimeDaysLate]);
  }
});

it("keeps the set as it was fixed, so later comparisons stay fair", () => {
  expect([set.length, set.reduce((n, b) => n + b.checked.length, 0), set.reduce((n, b) => n + b.checked.filter((c) => c.late).length, 0)]).toEqual([20, 4654, 2227]);
});
