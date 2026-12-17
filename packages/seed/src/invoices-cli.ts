import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { generateInvoices, invoicesToCsv } from "./invoices";

const { values } = parseArgs({
  options: {
    buyers: { type: "string", default: "40" },
    seed: { type: "string", default: "42" },
    "as-of": { type: "string", default: "2026-12-17" },
    out: { type: "string", default: "data/generated" },
  },
});

const asOf = values["as-of"]!;
const d = generateInvoices(Number(values.buyers), Number(values.seed), asOf);
await mkdir(values.out!, { recursive: true });
for (const [name, rows] of [[`invoices_${asOf}.csv`, d.rows], [`invoices_${asOf}_dirty.csv`, d.dirty]] as const) {
  const file = path.join(values.out!, name);
  await writeFile(file, invoicesToCsv([...rows]), "utf8");
  console.log(`wrote ${file} (${rows.length} rows)`);
}
const open = d.rows.filter((r) => !r.paid_on).length;
console.log(`${d.buyers.length} buyers for ${d.seller.legalName}; ${open} open invoices`);
