import { readFile } from "node:fs/promises";
import path from "node:path";
import { connect } from "../client";
import { ingestCsv } from "../intake";
import { migrate } from "../migrate";

const file = process.argv[2];
if (!file) {
  console.error("Usage: npm run intake -- <path/to/accounts.csv>");
  process.exit(1);
}

const db = await connect();
try {
  await migrate(db);
  const result = await ingestCsv(db, path.basename(file), await readFile(file, "utf8"));
  console.log(`Batch #${result.batchId}: ${result.totalRows} rows`);
  console.log(`  cases created : ${result.casesCreated}`);
  console.log(`  cases updated : ${result.casesUpdated}`);
  console.log(`  rows skipped  : ${result.skipped.length}`);
  console.log(`  rows rejected : ${result.rejected.length}`);
  if (result.duplicateOfBatchId) {
    console.log(`  note: identical file already loaded as batch #${result.duplicateOfBatchId}; no duplicate cases created`);
  }
  for (const r of result.rejected.slice(0, 10)) console.log(`  rejected row ${r.rowNumber}: ${r.reason}`);
  if (result.rejected.length > 10) console.log(`  ...and ${result.rejected.length - 10} more`);
  const total = await db.query<{ n: number }>("select count(*)::int as n from cases");
  console.log(`Total cases in database: ${total.rows[0]!.n}`);
} finally {
  await db.close();
}
