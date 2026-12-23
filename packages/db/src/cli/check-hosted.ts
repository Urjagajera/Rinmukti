import { connect, loadDotEnv, verifyMigrations } from "../index";

loadDotEnv();
if (!process.env.SUPABASE_POOLER_URL && !process.env.DATABASE_URL) {
  throw new Error("Set SUPABASE_POOLER_URL or DATABASE_URL to check hosted Postgres");
}
const db = await connect();
try {
  await verifyMigrations(db);
  console.log("PostgreSQL connected. All Rinmukti migrations present.");
} catch (err) {
  console.error("PostgreSQL check failed. Check connectivity, TLS, credentials and migrations.",
    (err as {code?: string}).code ?? "");
  process.exitCode = 1;
} finally {
  await db.close();
}
