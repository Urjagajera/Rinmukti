/**
 * M63: the operator's tool for backups, bringing records back, and deletions that owners asked for. See docs/14-records-runbook.md.
 *   npm run data -- backup                     take a backup, test it, keep it in .backups/
 *   npm run data -- check <file>               test a backup without touching any database
 *   npm run data -- restore <file> [--local <folder>]   fill an empty database (RESTORE_DATABASE_URL, or a local folder)
 *   npm run data -- release --by "<name>"      let reminders and calls start again after a restore
 *   npm run data -- deletions                  what owners asked for, and what each would remove
 *   npm run data -- delete <request> --code <business code>   carry one out
 */
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  BACKUPS_KEPT_DAYS, checkOpenPayments, connect, countBusiness, executeDeletion, fromPglite, listDeleted, listDeletions, loadDotEnv, mockGateway, razorpayGateway,
  releaseOutreach, restoreBackup, takeCheckedBackup, verifyAuditLog, type Db, type DeletedBusiness, type Restored,
} from "@rinmukti/db";

const DIR = path.resolve(process.env.BACKUP_DIR || ".backups");
const LEDGER = path.join(DIR, "deleted-businesses.json");
const NAME = /^rinmukti-(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2})\.backup$/;

function passphrase() {
  const p = process.env.BACKUP_PASSPHRASE ?? "";
  if (p.length < 16) throw new Error("Set BACKUP_PASSPHRASE in .env: at least 16 characters. Keep a copy somewhere else, because a backup cannot be opened without it.");
  return p;
}
/** Written under another name first, so a crash never leaves half a file that looks whole. Readable by this user only. */
async function store(file: string, content: string | Uint8Array) {
  await mkdir(DIR, { recursive: true, mode: 0o700 });
  await writeFile(`${file}.part`, content, { mode: 0o600 });
  await rename(`${file}.part`, file);
}
const readLedger = async (file: string): Promise<DeletedBusiness[]> => (existsSync(file) ? JSON.parse(await readFile(file, "utf8")) : []);
/** A backup made before a deletion still has that business. This list is how a restore knows to remove it again. */
async function saveLedger(db: Db) {
  const all = new Map([...await readLedger(LEDGER), ...await listDeleted(db)].map((d) => [`${d.sellerId} ${d.code} ${d.createdAt}`, d]));
  await store(LEDGER, JSON.stringify([...all.values()], null, 1));
}
const where = () => {
  const url = process.env.SUPABASE_POOLER_URL || process.env.DATABASE_URL;
  return url ? new URL(url).hostname : `local folder ${process.env.LOCAL_DB_DIR ?? ".local-db"}`;
};
const rupees = (n: string | number) => `₹${Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`;
function describe({ header: { takenAt, totals: t } }: Pick<Restored, "header">) {
  console.log(`  Recovery point: ${takenAt}`);
  console.log(`  ${t.invoices} bills, ${rupees(t.outstanding)} outstanding, ${rupees(t.paid)} paid, ${t.receipts} receipts (${rupees(Number(t.receiptPaise) / 100)}), ${t.proofs} proof files`);
  console.log(`  History ${t.historyIntact ? "complete and unchanged" : "DOES NOT VERIFY, and did not when the backup was taken"}`);
}

async function main() {
  loadDotEnv();
  const { positionals: [command, arg], values } = parseArgs({ allowPositionals: true, options: { local: { type: "string" }, by: { type: "string" }, code: { type: "string" } } });

  if (command === "backup") {
    const secret = passphrase();
    console.log(`Backing up ${where()}`);
    const db = await connect();
    try {
      const b = await takeCheckedBackup(db, secret);
      const file = path.join(DIR, `rinmukti-${b.header.takenAt.slice(0, 19).replaceAll(":", "-")}.backup`);
      await store(file, b.file);
      await saveLedger(db);
      await b.record();
      describe(b);
      console.log(`  Tested: all ${b.rows} rows came back and matched, in ${b.restoreSeconds} s (${b.seconds} s with taking it)\n  Saved: ${file}`);
      // Only once a newer good one is safe. The deletion promise depends on old ones going.
      for (const f of await readdir(DIR)) {
        const at = NAME.exec(f)?.[1];
        if (at && Date.parse(at.replace(/T(\d\d)-(\d\d)-(\d\d)/, "T$1:$2:$3Z")) < Date.now() - BACKUPS_KEPT_DAYS * 86_400_000) { await rm(path.join(DIR, f)); console.log(`  Removed ${f}: older than ${BACKUPS_KEPT_DAYS} days`); }
      }
    } finally { await db.close(); }
    return;
  }

  if ((command === "check" || command === "restore") && arg) {
    const secret = passphrase();
    const file = await readFile(arg);
    const ledger = path.join(path.dirname(path.resolve(arg)), path.basename(LEDGER));
    const deleted = await readLedger(ledger);
    let db: Db;
    if (command === "check") {
      const { PGlite } = await import("@electric-sql/pglite");
      db = fromPglite(new PGlite());
    } else {
      const url = process.env.RESTORE_DATABASE_URL;
      if (Boolean(url) === Boolean(values.local)) throw new Error("Say where to: --local <new folder>, or RESTORE_DATABASE_URL for a new, empty database. Not both.");
      process.env.SUPABASE_POOLER_URL = "";
      process.env.DATABASE_URL = url ?? "";
      if (values.local) process.env.LOCAL_DB_DIR = values.local;
      console.log(`Filling ${where()}`);
      db = await connect();
    }
    try {
      const r = await restoreBackup(db, file, secret, deleted);
      describe(r);
      console.log(`  All ${r.rows} rows match the backup. Took ${r.seconds} s.`);
      if (!existsSync(ledger)) console.warn("  No deleted-businesses.json beside the backup. If a business was deleted since, delete it again before anyone signs in.");
      else console.log(`  Deleted again because the owner had asked for it: ${r.deletedAgain}`);
      if (command === "restore") console.log(`  Reminders, emails and calls are paused. Check the records, then: npm run data -- release --by "<your name>"`);
    } finally { await db.close(); }
    return;
  }

  if (command === "release" && values.by?.trim()) {
    console.log(`Releasing ${where()}`);
    const db = await connect();
    try {
      const r = await releaseOutreach(db, values.by.trim().slice(0, 60), new Date());
      console.log(r ? `Reminders and calls can start again. Closed without sending: ${r.reminders} reminders due by today, ${r.messages} waiting emails, ${r.calls} planned calls.` : "Nothing was paused.");
    } finally { await db.close(); }
    return;
  }

  if (command === "deletions" || (command === "delete" && arg && values.code)) {
    console.log(`Database: ${where()}`);
    const db = await connect();
    try {
      if (command === "deletions") {
        const open = await listDeletions(db);
        if (!open.length) console.log("No open requests.");
        for (const d of open) {
          const counts = Object.entries(await countBusiness(db, d.sellerId)).filter(([, n]) => n);
          const due = new Date(d.executeAfter) <= new Date();
          console.log(`Request ${d.id}: ${d.code}, ${d.name}. ${due ? "The wait is over" : "The owner can cancel until"} ${new Date(d.executeAfter).toISOString()}\n  Would remove: ${counts.map(([t, n]) => `${t} ${n}`).join(", ")}`);
        }
        return;
      }
      const { RAZORPAY_KEY_ID: keyId, RAZORPAY_KEY_SECRET: keySecret, RAZORPAY_WEBHOOK_SECRET: webhookSecret } = process.env;
      const publicBaseUrl = process.env.PUBLIC_BASE_URL ?? "http://localhost:8787";
      const gateway = keyId && keySecret && webhookSecret ? razorpayGateway({ keyId, keySecret, webhookSecret, publicBaseUrl }) : mockGateway({ publicBaseUrl });
      await checkOpenPayments(db, gateway); // a payment made a minute ago must be seen first
      const removed = await executeDeletion(db, Number(arg), values.code!, gateway, new Date());
      console.log(`Deleted: ${Object.values(removed).reduce((a, b) => a + b, 0)} rows. The request is kept as proof.`);
      console.log(`  The shared history ${(await verifyAuditLog(db)).ok ? "still verifies" : "DOES NOT VERIFY: stop and look into it before anything else"}`);
      await saveLedger(db);
    } finally { await db.close(); }
    return;
  }
  throw new Error("Use: backup | check <file> | restore <file> [--local <folder>] | release --by <name> | deletions | delete <request> --code <code>");
}

main().catch((e) => { console.error(e instanceof Error ? e.message : "Failed"); process.exitCode = 1; });
