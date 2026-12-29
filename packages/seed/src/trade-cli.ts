import { createHash } from "node:crypto";
import { closeSync, mkdirSync, openSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { DEFAULT_SEED, DESIGN } from "./trade";
import { tradeDataset } from "./tradeDataset";

const { values } = parseArgs({ options: {
  preset: { type: "string", default: "smoke" }, seed: { type: "string", default: String(DEFAULT_SEED) },
  out: { type: "string" },
} });
const { preset } = values;
if (preset !== "smoke" && preset !== "full") throw Error("Choose smoke or full");
if (!/^\d+$/.test(values.seed!) || Number(values.seed) > 0xffffffff) throw Error("Use an unsigned 32-bit seed");
const seed = Number(values.seed);
const dir = values.out ?? `data/generated/trade-v${DESIGN.version}-${preset}-${seed}`;
mkdirSync(dirname(dir), { recursive: true });
mkdirSync(dir); // Refuse to mix two runs or overwrite a frozen partition.
const files = new Map<string, { fd: number; rows: number; buffer: string; hash: ReturnType<typeof createHash> }>();
try {
  const report = tradeDataset(preset, seed, (name, row) => {
    const path = name+".jsonl";
    let file = files.get(path);
    if (!file) {
      file = { fd: openSync(join(dir,path), "wx"), rows: 0, buffer: "", hash: createHash("sha256") };
      files.set(path,file);
    }
    file.rows++;
    const line = JSON.stringify(row)+"\n";
    file.hash.update(line);
    file.buffer += line;
    if (file.buffer.length >= 65536) {
      writeFileSync(file.fd,file.buffer);
      file.buffer = "";
    }
  });
  const outputs = Object.fromEntries([...files].map(([path,file]) => {
    writeFileSync(file.fd,file.buffer);
    return [path, { rows: file.rows, sha256: file.hash.digest("hex") }];
  }));
  const manifest = JSON.stringify({ ...report, outputs }, null, 2)+"\n";
  writeFileSync(join(dir,"manifest.json"),manifest,{ flag: "wx" });
  console.log(join(dir,"manifest.json"), report.splits, report.excluded);
} finally {
  for (const file of files.values()) closeSync(file.fd);
}
