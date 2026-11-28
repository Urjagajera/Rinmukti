import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { generatePortfolio, toCsv } from "./portfolio";

const { values } = parseArgs({
  options: {
    count: { type: "string", default: "500" },
    seed: { type: "string", default: "42" },
    "as-of": { type: "string", default: "2026-11-28" },
    out: { type: "string", default: "data/generated" },
  },
});

const count = Number(values.count);
const seed = Number(values.seed);
const asOf = values["as-of"]!;
const out = values.out!;

const p = generatePortfolio(count, seed, asOf);
await mkdir(out, { recursive: true });
const files: Array<[string, string]> = [
  [`portfolio_${asOf}.csv`, toCsv(p.snapshot)],
  [`portfolio_${asOf}_plus7.csv`, toCsv(p.nextSnapshot)],
  [`portfolio_${asOf}_dirty.csv`, toCsv(p.dirty)],
];
for (const [name, csv] of files) {
  await writeFile(path.join(out, name), csv, "utf8");
  console.log(`wrote ${path.join(out, name)} (${csv.trim().split("\n").length - 1} rows)`);
}
