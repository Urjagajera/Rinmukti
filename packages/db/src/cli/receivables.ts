import { parseArgs } from "node:util";
import { formatInr, type RiskBand } from "@rinmukti/core";
import { DEMO_SELLER } from "@rinmukti/seed";
import { connect } from "../client";
import { migrate } from "../migrate";
import { getReceivables, scoreOpenInvoices, sellerIdByCode } from "../invoices";

const { values } = parseArgs({
  options: {
    seller: { type: "string", default: DEMO_SELLER.code },
    "as-of": { type: "string", default: new Date().toISOString().slice(0, 10) },
    band: { type: "string" },
    limit: { type: "string", default: "10" },
    rescore: { type: "boolean", default: false },
  },
});

const db = await connect();
try {
  await migrate(db);
  const sellerId = await sellerIdByCode(db, values.seller!);
  if (sellerId === null) throw new Error(`unknown seller ${values.seller}; load invoices first (npm run invoices:intake)`);
  const asOf = values["as-of"]!;
  if (values.rescore) console.log(`Rescored ${await db.transaction((tx) => scoreOpenInvoices(tx, sellerId, asOf))} open invoices.\n`);

  const { items, summary: s } = await getReceivables(db, sellerId, asOf, {
    band: values.band?.toUpperCase() as RiskBand | undefined,
    limit: Number(values.limit),
  });
  console.log(`Receivables as of ${asOf}`);
  console.log(`  open invoices ${s.openInvoices} | outstanding ₹${formatInr(s.outstanding)} | overdue ₹${formatInr(s.overdue)}`);
  console.log(`  at risk (HIGH) ₹${formatInr(s.atRisk)} | expected in ${s.expectedWithinDays} days ₹${formatInr(s.expectedSoon)} | DSO (${s.dsoPeriodDays} days) ${s.dso}`);
  console.log(`\nTop ${items.length}${values.band ? ` (${values.band.toUpperCase()})` : ""}:`);
  items.forEach((q, i) => {
    const due = q.daysToDue < 0 ? `${-q.daysToDue}d overdue` : q.daysToDue === 0 ? "due today" : `due in ${q.daysToDue}d`;
    console.log(
      `${String(i + 1).padStart(2)}. ${q.band.padEnd(6)} ${q.score.toFixed(1).padStart(5)} | ${q.invoiceNumber} ${q.buyerName} (${q.buyerCity}) | ` +
      `₹${formatInr(q.outstanding)} ${due} | expected ${q.expectedPayDate ?? "unknown"}` +
      (q.statutoryDueDate ? ` | MSMED due ${q.statutoryDueDate}${q.s43bhApplies ? ", 43B(h)" : ""}` : ""),
    );
    if (q.reasons.length) console.log(`      why: ${q.reasons.map((r) => `${r.text} (+${r.points})`).join("; ")}`);
  });
} finally {
  await db.close();
}
