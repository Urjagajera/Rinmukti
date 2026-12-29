import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { benchmarkRows } from "./benchmark";
import { DEFAULT_SEED, generateSeller, PRESETS } from "./trade";

const lines: string[] = [];
for (let i=1; i<=PRESETS.full.sellers; i++) {
  const { buyers, unseen } = generateSeller(i, "full", DEFAULT_SEED);
  for (const { bills } of buyers) {
    for (const row of benchmarkRows(bills, unseen)) lines.push(JSON.stringify(row));
  }
}
const content = lines.join("\n")+"\n";
const digest = createHash("sha256").update(content).digest("hex");
const file = "data/generated/Rinmukti_M93.jsonl.gz";
await mkdir("data/generated", { recursive: true });
await writeFile(file, gzipSync(content), { flag: "wx" });
console.log(file, lines.length, "rows, uncompressed SHA-256", digest);
