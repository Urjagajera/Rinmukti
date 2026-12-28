/**
 * npm run scale                                          10,000 bills from many small buyers, about a minute
 * npm run scale -- --bills 50000 --shape few             twenty buyers who order all the time
 * SCALE_DATABASE_URL=postgres://… npm run scale -- …     an empty Postgres on this computer instead of the built-in database
 * It never reads .env and refuses a database elsewhere, so it cannot fill the live one with made-up bills.
 */
import { cpus } from "node:os";
import { parseArgs } from "node:util";
import { PGlite } from "@electric-sql/pglite";
import { connect, fromPglite, migrate } from "@rinmukti/db";
import type { Shape } from "@rinmukti/seed";
import { measureScale } from "./scale";

const { values } = parseArgs({ options: { bills: { type: "string", default: "10000" }, shape: { type: "string", default: "many" }, samples: { type: "string", default: "100" }, json: { type: "boolean", default: false } } });
const bills = Number(values.bills);
const samples = Number(values.samples);
if (!Number.isInteger(bills) || bills < 300 || !Number.isInteger(samples) || samples < 1 || !["many", "few"].includes(values.shape)) {
  throw new Error("Use --bills (300 or more), --shape many or few, and --samples (1 or more)");
}
const url = process.env.SCALE_DATABASE_URL;
if (url && !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) throw new Error("SCALE_DATABASE_URL must be on this computer");
delete process.env.SUPABASE_POOLER_URL;
if (url) process.env.DATABASE_URL = url;
const db = url ? await connect() : fromPglite(new PGlite());
if (url && (await db.query("select 1 from pg_tables where tablename = 'sellers'")).rows.length) throw new Error("That database is not empty");
await migrate(db);

const say = values.json ? () => {} : (line: string) => console.log(line);
let peak = 0;
const watch = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 200);
say(`${bills} bills, ${values.shape} buyers, ${url ? "Postgres on this computer" : "built-in database"}, Node ${process.version}, ${cpus()[0]!.model.trim()}\n`);
const cpu = process.cpuUsage();
const from = performance.now();
const report = await measureScale(db, { bills, shape: values.shape as Shape, samples, log: say });
clearInterval(watch);
const used = process.cpuUsage(cpu);
const whole = { seconds: Math.round((performance.now() - from) / 1000), cpuSeconds: Math.round((used.user + used.system) / 1e6), peakMb: Math.round(peak / 2 ** 20) };
say(`\nFollow-up list ${report.fingerprint}. Whole run ${whole.seconds} s, processor ${whole.cpuSeconds} s, at most ${whole.peakMb} MB.`);
if (values.json) console.log(JSON.stringify({ ...report, whole }));
await db.close();
if (report.checks.some((c) => !c.ok)) process.exitCode = 1;
