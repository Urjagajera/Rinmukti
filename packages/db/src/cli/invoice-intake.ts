import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { DEMO_SELLER } from "@rinmukti/seed";
import { connect } from "../client";
import { migrate } from "../migrate";
import { ingestInvoiceCsv, sellerIdByCode, upsertSeller } from "../invoices";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    seller: { type: "string", default: DEMO_SELLER.code },
    "as-of": { type: "string", default: new Date().toISOString().slice(0, 10) },
  },
});
const file = positionals[0];
if (!file) {
  console.error("usage: npm run invoices:intake -- <invoices.csv> [--seller CODE] [--as-of YYYY-MM-DD]");
  process.exit(1);
}

const db = await connect();
try {
  await migrate(db);
  let sellerId = await sellerIdByCode(db, values.seller!);
  if (sellerId === null) {
    if (values.seller!.toUpperCase() !== DEMO_SELLER.code) throw new Error(`unknown seller ${values.seller}`);
    sellerId = await upsertSeller(db, DEMO_SELLER);
    console.log(`Created demo seller ${DEMO_SELLER.legalName} (${DEMO_SELLER.code}).`);
  }
  const r = await ingestInvoiceCsv(db, sellerId, path.basename(file), await readFile(file, "utf8"), values["as-of"]!);
  console.log(`Batch ${r.batchId}: ${r.totalRows} rows, ${r.invoicesCreated} created, ${r.invoicesUpdated} updated, ` +
    `${r.skipped.length} skipped, ${r.rejected.length} rejected; ${r.scored} open invoices scored.`);
  if (r.duplicateOfBatchId) console.log(`Same file as batch ${r.duplicateOfBatchId}: nothing new was created.`);
  for (const x of r.rejected) console.log(`  rejected row ${x.rowNumber}: ${x.reason}`);
  for (const x of r.skipped) console.log(`  skipped row ${x.rowNumber} (${x.invoiceNumber}): ${x.reason}`);
} finally {
  await db.close();
}
