import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Db } from "./client";

export const MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../supabase/migrations",
);

/** Applies supabase/migrations/*.sql in filename order, each once, each in its own transaction. only: just these, to match an older backup. */
export async function migrate(db: Db, dir = MIGRATIONS_DIR, only?: string[]): Promise<string[]> {
  await db.exec(`create table if not exists schema_migrations (
    name text primary key,
    applied_at timestamptz not null default now()
  )`);
  const applied = new Set(
    (await db.query<{ name: string }>("select name from schema_migrations")).rows.map((r) => r.name),
  );
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql") && (!only || only.includes(f))).sort();
  const ran: string[] = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = await readFile(path.join(dir, file), "utf8");
    await db.transaction(async (tx) => {
      await tx.exec(sql);
      await tx.query("insert into schema_migrations (name) values ($1)", [file]);
    });
    ran.push(file);
  }
  return ran;
}

/** Cloud instances must never race to change shared schema on cold start. */
export async function verifyMigrations(db: Db) {
  const expected = (await readdir(MIGRATIONS_DIR)).filter(name => name.endsWith(".sql"));
  const { rows } = await db.query<{ name: string }>("select name from schema_migrations");
  const installed = new Set(rows.map(row => row.name));
  if (!expected.length || expected.some(name => !installed.has(name))) {
    throw new Error("Missing migrations. Run npm run db:migrate once before deploying the API.");
  }
}
