import { loadDotEnv } from "@rinmukti/db";
import { preflight } from "./preflight";

const args = process.argv.slice(2);
if (args.some(arg => !["--hosted", "--json"].includes(arg))) {
  console.error("Usage: npm run release:check -- [--hosted] [--json]");
  process.exitCode = 2;
} else {
  loadDotEnv();
  const hosted = args.includes("--hosted");
  const findings = preflight(process.env, hosted);
  const ok = !findings.some(item => item.level === "fail");
  if (args.includes("--json")) {
    console.log(JSON.stringify({ ok, hosted, findings }));
  } else {
    console.log("Offline demo configuration check. No services contacted.");
    for (const { level, area, message } of findings) console.log(`[${level.toUpperCase()}] ${area} — ${message}`);
    console.log(ok ? "Configuration checks passed. Review warnings before rehearsal." : "Resolve failures before rehearsal.");
  }
  if (!ok) process.exitCode = 1;
}
