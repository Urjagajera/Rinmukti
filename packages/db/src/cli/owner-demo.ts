/**
 * Prepares the owner dashboard demo in one step (synthetic, fictional data only):
 *   npm run owner:demo                          seller TAPI, PIN 2468, 40 buyers, reminders sent at 11:00 IST
 *   npm run owner:demo -- --pin 1357 --buyers 25 --as-of 2026-12-17
 *
 * Creates the demo seller, sets the owner PIN, imports a generated books export, scores the invoices
 * and runs one reminder round (messages go to an in-memory outbox; nothing leaves this machine).
 * Running it again is safe: the same file is recognised and nothing is counted twice.
 */
import { parseArgs } from "node:util";
import { DEMO_SELLER, generateInvoices, invoicesToCsv } from "@rinmukti/seed";
import { connect } from "../client";
import { migrate } from "../migrate";
import { ingestInvoiceCsv, upsertSeller } from "../invoices";
import { dispatchReminders, memoryOutbox } from "../reminders";
import { setOwnerPin } from "../owner";

const { values } = parseArgs({
  options: {
    pin: { type: "string", default: "2468" },
    "owner-name": { type: "string", default: "Demo Owner" },
    buyers: { type: "string", default: "40" },
    seed: { type: "string", default: "42" },
    "as-of": { type: "string", default: new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10) },
    "base-url": { type: "string", default: process.env.PUBLIC_BASE_URL ?? "http://localhost:8787" },
  },
});

const asOf = values["as-of"]!;
const db = await connect();
try {
  await migrate(db);
  const sellerId = await upsertSeller(db, DEMO_SELLER);
  await setOwnerPin(db, sellerId, values.pin!, values["owner-name"]);

  const data = generateInvoices(Number(values.buyers), Number(values.seed), asOf);
  const r = await ingestInvoiceCsv(db, sellerId, `invoices_${asOf}.csv`, invoicesToCsv(data.rows), asOf);
  console.log(
    `Invoices: ${r.totalRows} rows, ${r.invoicesCreated} created, ${r.invoicesUpdated} updated, ${r.skipped.length} paid and skipped` +
      (r.duplicateOfBatchId ? ` (same file as batch ${r.duplicateOfBatchId})` : ""),
  );

  const at = new Date(`${asOf}T11:00:00+05:30`);
  const d = await dispatchReminders(db, sellerId, at, memoryOutbox(), { baseUrl: values["base-url"]! });
  console.log(`Reminders at 11:00 IST: ${d.messagesSent} messages, ${d.invoicesCovered} invoices, ${d.ownerTasks} owner tasks`);
  console.log(`\nOwner sign-in: business code ${DEMO_SELLER.code}, PIN ${values.pin} (demo data only)`);
} finally {
  await db.close();
}
