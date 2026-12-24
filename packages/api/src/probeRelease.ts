import { parseArgs } from "node:util";
import { probeRelease } from "./releaseProbe";

try {
  const { values } = parseArgs({ options: {
    api: { type: "string" }, dashboard: { type: "string" },
    scheduler: { type: "boolean" }, json: { type: "boolean" },
  } });
  const report = await probeRelease(values.api ?? "", values.dashboard ?? "", !!values.scheduler);
  if (values.json) console.log(JSON.stringify(report));
  else for (const { area, level, message } of report.findings) {
    console.log(`[${level.toUpperCase()}] ${area} — ${message}`);
  }
  if (!report.ok) process.exitCode = 1;
} catch {
  console.error("Usage: npm run release:probe -- --api https://api.example.org --dashboard https://app.example.org [--scheduler] [--json]");
  process.exitCode = 2;
}
