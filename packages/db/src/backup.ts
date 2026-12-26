/**
 * M63: one encrypted file with every row, and a way to bring it back into an empty database.
 * A backup counts only after it was brought back somewhere else and every table matched.
 * The file is one gzip of JSON lines, sealed with AES-256-GCM: a cut-off or changed file does not open.
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { readdir } from "node:fs/promises";
import { gunzipSync, gzipSync } from "node:zlib";
import { appendAudit, verifyAuditLog } from "./audit";
import { eraseBusiness, type DeletedBusiness } from "./businessData";
import type { Db } from "./client";
import { migrate, MIGRATIONS_DIR } from "./migrate";

const MAGIC = Buffer.from("RMKB1\n");
const [SALT, IV, TAG] = [16, 12, 16];
const BATCH = 200;

/** What a person can compare by eye. Every table is also compared row by row through `tables`. */
export interface Totals { invoices: number; outstanding: string; paid: string; receipts: number; receiptPaise: string; proofs: number; historyIntact: boolean }
interface Header { takenAt: string; migrations: string[]; tables: Record<string, { rows: number; digest: string }>; totals: Totals }
export class BackupError extends Error {}

const key = (passphrase: string, salt: Buffer) => {
  if (passphrase.length < 16) throw new BackupError("BACKUP_PASSPHRASE must have at least 16 characters.");
  return scryptSync(passphrase, salt, 32);
};
/** Values must read the same on every server, or equal rows would look different. */
const SAME_TEXT = "set local timezone = 'UTC'; set local bytea_output = 'hex'; set local datestyle = 'ISO'";
const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;

async function tableNames(tx: Db) {
  return (await tx.query<{ t: string }>(
    "select table_name as t from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' and table_name <> 'schema_migrations' order by 1")).rows.map((r) => r.t);
}
async function digests(tx: Db, tables: string[]): Promise<Header["tables"]> {
  const out: Header["tables"] = {};
  for (const t of tables) {
    const r = (await tx.query<{ rows: number; digest: string }>(
      `select count(*)::int as rows, md5(coalesce(string_agg(h, '' order by h collate "C"), '')) as digest from (select md5(to_jsonb(t)::text) as h from ${quoted(t)} t) x`)).rows[0]!;
    out[t] = { rows: r.rows, digest: r.digest };
  }
  return out;
}
async function readTotals(tx: Db): Promise<Totals> {
  const t = (await tx.query<Omit<Totals, "historyIntact">>(
    `select count(*)::int as invoices, coalesce(sum(amount - amount_paid) filter (where status not in ('paid', 'written_off')), 0)::text as outstanding, coalesce(sum(amount_paid), 0)::text as paid,
            (select count(*)::int from invoice_gateway_payments) as receipts, (select coalesce(sum(amount_paise), 0)::text from invoice_gateway_payments) as "receiptPaise",
            (select count(*)::int from delivery_evidence) as proofs from invoices`)).rows[0]!;
  return { ...t, historyIntact: (await verifyAuditLog(tx)).ok };
}

// ponytail: the whole file is held in memory. Stream it when a database nears 1 GB.
export async function takeBackup(db: Db, passphrase: string): Promise<{ file: Buffer; header: Header }> {
  const salt = randomBytes(SALT), iv = randomBytes(IV);
  const secret = key(passphrase, salt);
  const lines: Buffer[] = [];
  const header = await db.transaction(async (tx): Promise<Header> => {
    await tx.exec("set transaction isolation level repeatable read"); // every table at the same moment
    await tx.exec(SAME_TEXT);
    const takenAt = new Date((await tx.query<{ at: Date }>("select now() as at")).rows[0]!.at).toISOString();
    const migrations = (await tx.query<{ name: string }>("select name from schema_migrations order by name")).rows.map((r) => r.name);
    const tables = await tableNames(tx);
    for (const t of tables) {
      await tx.exec(`declare backup_rows no scroll cursor for select to_jsonb(t)::text as r from ${quoted(t)} t`);
      for (;;) {
        const { rows } = await tx.query<{ r: string }>(`fetch ${BATCH} from backup_rows`);
        if (!rows.length) break;
        // Kept as the database wrote it, so no number is rounded on the way.
        lines.push(Buffer.from(`${JSON.stringify(t)}\t[${rows.map((x) => x.r).join(",")}]\n`));
      }
      await tx.exec("close backup_rows");
    }
    return { takenAt, migrations, tables: await digests(tx, tables), totals: await readTotals(tx) };
  });
  const cipher = createCipheriv("aes-256-gcm", secret, iv);
  const body = gzipSync(Buffer.concat([Buffer.from(JSON.stringify(header) + "\n"), ...lines]));
  return { file: Buffer.concat([MAGIC, salt, iv, cipher.update(body), cipher.final(), cipher.getAuthTag()]), header };
}

function openBackup(file: Buffer, passphrase: string): { header: Header; batches: Array<{ table: string; rows: string }> } {
  const start = MAGIC.length + SALT + IV;
  if (file.length < start + TAG || !file.subarray(0, MAGIC.length).equals(MAGIC)) throw new BackupError("This is not a complete Rinmukti backup.");
  const decipher = createDecipheriv("aes-256-gcm", key(passphrase, file.subarray(MAGIC.length, MAGIC.length + SALT)), file.subarray(MAGIC.length + SALT, start), { authTagLength: TAG });
  decipher.setAuthTag(file.subarray(-TAG));
  let plain: Buffer;
  try {
    plain = gunzipSync(Buffer.concat([decipher.update(file.subarray(start, -TAG)), decipher.final()]));
  } catch {
    throw new BackupError("The backup does not open: it is incomplete, was changed, or the passphrase is not the one it was made with.");
  }
  const lines: Buffer[] = [];
  for (let from = 0, to; (to = plain.indexOf(10, from)) >= 0; from = to + 1) lines.push(plain.subarray(from, to));
  return {
    header: JSON.parse(lines[0]!.toString()) as Header,
    batches: lines.slice(1).map((l) => { const tab = l.indexOf(9); return { table: JSON.parse(l.subarray(0, tab).toString()) as string, rows: l.subarray(tab + 1).toString() }; }),
  };
}

export interface Restored { header: Header; seconds: number; rows: number; deletedAgain: number }

/**
 * Fills an empty database from a backup, all of it or nothing, and compares every table before keeping it.
 * Then: nothing is sent until releaseOutreach, everyone signs in again, open codes stop working, and
 * businesses deleted after the backup was taken are deleted again.
 */
export async function restoreBackup(db: Db, file: Buffer, passphrase: string, deleted: DeletedBusiness[] = []): Promise<Restored> {
  const began = performance.now();
  const { header, batches } = openBackup(file, passphrase);
  const known = await readdir(MIGRATIONS_DIR);
  if (header.migrations.some((m) => !known.includes(m))) throw new BackupError("This backup was made by a newer version of Rinmukti. Use that version to bring it back.");
  await migrate(db, MIGRATIONS_DIR, header.migrations);
  const seconds = () => Math.round((performance.now() - began) / 100) / 10;
  const result = await db.transaction(async (tx) => {
    await tx.exec(SAME_TEXT);
    const installed = (await tx.query<{ name: string }>("select name from schema_migrations order by name")).rows.map((r) => r.name);
    if (installed.join() !== [...header.migrations].sort().join()) throw new BackupError("The database to fill has a different version. Use a new, empty database.");
    if ((await tx.query("select 1 from sellers union all select 1 from gateway_events union all select 1 from audit_log limit 1")).rows.length) {
      throw new BackupError("The database to fill already has records. Use a new, empty database.");
    }
    const tables = await tableNames(tx);
    if (tables.join() !== Object.keys(header.tables).sort().join()) throw new BackupError("The tables in the backup and the database are different.");
    // The rows are put back as they were: triggers would add events and retire links.
    await tx.exec("set local session_replication_role = replica");
    await tx.exec(`truncate ${tables.map(quoted).join(", ")}`);
    for (const b of batches) {
      if (!tables.includes(b.table)) throw new BackupError("The backup names a table that does not exist.");
      const t = quoted(b.table);
      await tx.query(`insert into ${t} overriding system value select r.* from jsonb_array_elements($1::jsonb) e, jsonb_populate_record(null::${t}, e) r`, [b.rows]);
    }
    await tx.exec("set local session_replication_role = origin");
    const now = { tables: await digests(tx, tables), totals: await readTotals(tx) };
    const different = tables.filter((t) => now.tables[t]!.digest !== header.tables[t]!.digest || now.tables[t]!.rows !== header.tables[t]!.rows);
    if (different.length) throw new BackupError(`These tables do not match the backup: ${different.join(", ")}. Nothing was kept.`);
    if (JSON.stringify(now.totals) !== JSON.stringify(header.totals)) throw new BackupError("The totals do not match the backup. Nothing was kept.");

    for (const { t, c } of (await tx.query<{ t: string; c: string }>(
      "select table_name as t, column_name as c from information_schema.columns where table_schema = 'public' and is_identity = 'YES'")).rows) {
      await tx.query(`select setval(pg_get_serial_sequence($1, $2), coalesce((select max(${quoted(c)}) from ${quoted(t)}), 0) + 1, false)`, [`public.${quoted(t)}`, c]);
    }
    const at = new Date();
    await tx.exec("update sellers set session_version = session_version + 1; update members set session_version = session_version + 1");
    await tx.query("update sign_ins set ended_at = $1 where ended_at is null", [at]);
    await tx.query("update buyer_access set ended_at = $1 where ended_at is null", [at]);
    await tx.query("update invites set cancelled_at = $1 where used_at is null and cancelled_at is null", [at]);
    // A key that was replaced after the backup must not work again.
    if (tables.includes("book_connections")) await tx.exec("update book_connections set secret = null, problem = 'access' where source = 'tally'");
    await tx.exec("update scheduler_jobs set lease_id = null, lease_until = null");
    let deletedAgain = 0;
    for (const d of deleted) {
      const still = (await tx.query("select 1 from sellers where id = $1 and code = $2 and date_trunc('milliseconds', created_at) = $3::timestamptz and legal_name <> 'Deleted business'", [d.sellerId, d.code, d.createdAt])).rows.length;
      if (!still) continue;
      await eraseBusiness(tx, d.sellerId, at);
      await tx.query("update deletion_requests set cancelled_at = null, done_at = $2, removed = '{}' where seller_id = $1 and cancelled_at is null and done_at is null", [d.sellerId, at]);
      deletedAgain++;
    }
    await tx.query("update restores set released_at = $1, released_by = 'restored again' where released_at is null", [at]);
    await tx.query("insert into restores (taken_at, restored_at, seconds) values ($1, $2, $3)", [header.takenAt, at, seconds()]);
    await appendAudit(tx, { actor: "operator", action: "data.restored", entityType: "restore", entityId: header.takenAt, payload: { deletedAgain }, at });
    return { deletedAgain };
  });
  await migrate(db); // an older backup is brought up to date once its rows are safe
  return { header, seconds: seconds(), rows: Object.values(header.tables).reduce((n, t) => n + t.rows, 0), ...result };
}

/** Takes a backup, brings it back into a throwaway database in memory, and only then records it as usable. */
export async function takeCheckedBackup(db: Db, passphrase: string) {
  const began = performance.now();
  const { file, header } = await takeBackup(db, passphrase);
  const [{ PGlite }, { fromPglite }] = await Promise.all([import("@electric-sql/pglite"), import("./client")]);
  const scratch = fromPglite(new PGlite());
  let restored: Restored;
  try { restored = await restoreBackup(scratch, file, passphrase); } finally { await scratch.close(); }
  const seconds = Math.round((performance.now() - began) / 100) / 10;
  /** Call once the file is safely stored: from then on owners are told about it. */
  const record = () => db.query("insert into backups (taken_at, seconds, rows, bytes) values ($1, $2, $3, $4)", [header.takenAt, seconds, restored.rows, file.length]);
  return { file, header, seconds, restoreSeconds: restored.seconds, rows: restored.rows, record };
}
