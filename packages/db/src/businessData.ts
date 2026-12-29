/**
 * M63: everything Rinmukti stores for one business, in one list. The owner's download, the count before a deletion
 * and the deletion itself all read it, so they cannot disagree. A test fails when a new table is on neither list below.
 */
import { appendAudit } from "./audit";
import type { Db } from "./client";
import { RuleError } from "./errors";
import { stopOpenLinks } from "./paymentLinks";
import type { PaymentGateway } from "./payments";
import { verifyPin } from "./pin";

export const DELETION_WAIT_DAYS = 14;
export const BACKUPS_KEPT_DAYS = 30;
const DOWNLOAD_WITHIN_DAYS = 7;
const DAY = 86_400_000;

interface Owned {
  table: string;
  /** Rows of business $1. */
  where: string;
  /** Name in the download. Absent: not in it, see `because`. */
  file?: string;
  because?: string;
  /** Columns that are never handed out: PINs, codes and links that open something. */
  secret?: string[];
}
const ownBill = "invoice_id in (select id from invoices where seller_id = $1)";
const ownSeller = "seller_id = $1";

/** In the order they can be deleted: a row goes before what it points to. */
export const OWNED: Owned[] = [
  { table: "delivery_events", file: "message-and-call-events", where: `message_id in (select id from reminder_messages where seller_id = $1) or call_id in (select id from voice_calls where ${ownBill})` },
  { table: "delivery_evidence", file: "proof-files", where: ownBill, secret: ["content"] }, // the files themselves go in proof/
  { table: "invoice_disputes", file: "problems-reported", where: ownBill },
  { table: "installment_plans", file: "installment-plans", where: ownBill },
  { table: "invoice_promises", file: "promised-dates", where: ownSeller },
  { table: "whatsapp_exchanges", file: "whatsapp-practice-messages", where: ownSeller },
  { table: "voice_calls", file: "calls", where: ownBill },
  { table: "invoice_reminders", file: "reminder-plan", where: ownBill },
  { table: "reminder_messages", file: "messages", where: ownSeller, secret: ["stop_token", "delivery_key"] },
  { table: "invoice_scores", file: "late-payment-scores", where: ownBill },
  { table: "invoice_payments", file: "payments-on-bills", where: ownBill },
  { table: "payment_proofs", file: "payment-proofs", where: ownSeller, secret: ["content", "signature"] }, // the files themselves go in proof/
  { table: "offline_payments", file: "cash-and-bank-payments", where: ownSeller, secret: ["once_key"] },
  { table: "invoice_gateway_payments", file: "online-payments-and-receipts", where: "link_id in (select id from invoice_payment_links where seller_id = $1)", secret: ["receipt_token", "gateway_event_id"] },
  {
    table: "gateway_events", because: "the payment company's own messages. The payments they reported are in online-payments-and-receipts",
    where: "payload #>> '{payload,payment_link,entity,id}' in (select provider_link_id from invoice_payment_links where seller_id = $1)",
  },
  { table: "invoice_payment_links", file: "payment-links", where: ownSeller, secret: ["short_url"] },
  { table: "invoices", file: "bills", where: ownSeller },
  { table: "ask_messages", because: "questions each person asked Rinmukti, which only they can see", where: "chat_id in (select id from ask_chats where seller_id = $1)" },
  { table: "ask_chats", because: "questions each person asked Rinmukti, which only they can see", where: ownSeller },
  { table: "buyer_access", because: "codes that let a buyer see their history", where: ownSeller },
  { table: "buyer_identity_checks", where: "buyer_id in (select id from buyers where seller_id = $1)", because: "Private identity reviews" },
  { table: "buyer_reviews", where: ownSeller, because: "Private notes on what to check about a buyer" },
  { table: "buyer_changes", file: "buyer-details-changed", where: "buyer_id in (select id from buyers where seller_id = $1)" },
  { table: "buyers", file: "buyers", where: ownSeller, secret: ["pay_token", "legal_name", "business_type", "registered_address", "udyam_reference"] },
  { table: "invoice_intake_rejections", file: "rows-not-imported", where: "batch_id in (select id from invoice_intake_batches where seller_id = $1)" },
  { table: "invoice_intake_batches", file: "imports", where: ownSeller },
  { table: "book_bills", because: "which bill in your accounting software is which bill here", where: "connection_id in (select id from book_connections where seller_id = $1)" },
  { table: "book_connections", because: "the access to your accounting software and the last copy read from it", where: ownSeller },
  { table: "import_layouts", because: "how the columns of your files were matched", where: ownSeller },
  { table: "notice_reads", because: "which notifications were read", where: ownSeller },
  { table: "owner_briefings", file: "daily-briefings", where: ownSeller },
  { table: "seller_settings", file: "rules", where: ownSeller },
  { table: "cash_balances", file: "bank-balances", where: ownSeller },
  { table: "cash_outgoings", file: "planned-payments", where: ownSeller },
  { table: "email_stops", file: "addresses-not-emailed", where: ownSeller },
  { table: "invites", because: "invite codes", where: ownSeller },
  { table: "alert_sent", because: "which alerts each phone already had", where: "device_id in (select d.id from alert_devices d join sign_ins s on s.id = d.sign_in_id where s.seller_id = $1)" },
  { table: "alert_devices", because: "the phones that get alerts", where: "sign_in_id in (select id from sign_ins where seller_id = $1)" },
  { table: "sign_ins", because: "devices that are signed in", where: ownSeller },
  { table: "plan_events", file: "plan-charges", where: ownSeller },
  { table: "seller_plans", file: "plan-and-limits", where: ownSeller },
  { table: "members", file: "team", where: ownSeller, secret: ["pin_hash", "session_version"] },
];
/** Not one business's own rows. sellers and deletion_requests stay behind as an empty entry and the proof of deletion. */
export const SHARED = [
  "sellers", "deletion_requests", "audit_log", "audit_head", "app_settings", "scheduler_jobs", "schema_migrations", "service_incidents",
  "provider_budget_locks", "provider_spend", "backups", "restores",
];
const SELLER_SECRET = ["owner_pin_hash", "recovery_hash", "session_version"];

const about = (type: string, table: string, bill = "null::bigint", buyer = "null::bigint") =>
  `select '${type}' as type, id::text as id, ${bill} as bill, ${buyer} as buyer from ${table} where ${OWNED.find((o) => o.table === table)!.where}`;
/** What business $1's history entries can be about, with the bill or buyer each belongs to. The log is shared, so entries are matched by this. */
export const HISTORY_ABOUT = [
  about("buyer", "buyers", undefined, "id"), about("invoice", "invoices", "id", "buyer_id"), about("offline_payment", "offline_payments", undefined, "buyer_id"), about("payment_proof", "payment_proofs", undefined, "buyer_id"),
  about("whatsapp_exchange", "whatsapp_exchanges", "invoice_id", "buyer_id"), about("member", "members"), about("invite", "invites"), about("invoice_intake_batch", "invoice_intake_batches"),
  ...[["delivery_evidence", "delivery_evidence"], ["installment_plan", "installment_plans"], ["invoice_dispute", "invoice_disputes"], ["invoice_reminder", "invoice_reminders"], ["voice_call", "voice_calls"]]
    .map(([type, table]) => about(type!, table!, "invoice_id")),
  "select 'seller', $1::bigint::text, null, null",
].join("\n  union all ");
const HISTORY = `(entity_type, entity_id) in (select type, id from (${HISTORY_ABOUT}) mine)`;

export async function countBusiness(db: Db, sellerId: number): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const o of OWNED) counts[o.table] = (await db.query<{ n: number }>(`select count(*)::int as n from ${o.table} where ${o.where}`, [sellerId])).rows[0]!.n;
  return counts;
}

export interface BusinessExport {
  code: string;
  tables: Array<{ file: string; columns: string[]; rows: Array<Record<string, unknown>> }>;
  proofs: Array<{ name: string; content: Uint8Array }>;
  leftOut: string[];
}

/** All of one business's records at one moment. Null when the PIN is wrong. */
// ponytail: built in memory. Stream it when a business has more proof files than fit (hundreds of MB).
export async function exportBusiness(db: Db, sellerId: number, pin: string, at: Date): Promise<BusinessExport | null> {
  const seller = await db.transaction((tx) => confirmOwner(tx, sellerId, pin));
  if (!seller) return null;
  const all = await db.transaction(async (tx) => {
    await tx.query("set transaction isolation level repeatable read");
    const read = async (table: string, file: string, where: string, secret: string[] = []) => {
      const columns = (await tx.query<{ c: string }>(
        "select column_name as c from information_schema.columns where table_schema = 'public' and table_name = $1 order by ordinal_position", [table])).rows.map((r) => r.c).filter((c) => !secret.includes(c));
      const rows = (await tx.query<{ r: Record<string, unknown> }>(`select to_jsonb(t) - $2::text[] as r from ${table} t where ${where} order by 1`, [sellerId, secret])).rows.map((r) => r.r);
      // A message to a buyer contains that buyer's payment link, which works for anyone who has it.
      for (const row of rows) for (const c of ["body", "reply", "owner_reply"]) if (typeof row[c] === "string") row[c] = (row[c] as string).replace(/https?:\/\/\S+/g, "[link removed]");
      return { file, columns, rows };
    };
    const tables = [await read("sellers", "business", "id = $1", SELLER_SECRET)];
    for (const o of OWNED) if (o.file) tables.push(await read(o.table, o.file, o.where, o.secret));
    tables.push(await read("audit_log", "history", HISTORY));
    const proofs = (await tx.query<{ id: number; filename: string; content: Uint8Array }>(
      `select id::int, filename, content from delivery_evidence where ${ownBill}
       union all select id::int, 'payment.' || case mime when 'application/pdf' then 'pdf' when 'image/png' then 'png' else 'jpg' end, content from payment_proofs where seller_id = $1 order by 1, 2`, [sellerId])).rows
      .map((p) => ({ name: `${p.id}-${p.filename.replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "-").slice(-100)}`, content: p.content }));
    return { code: seller.code, tables, proofs, leftOut: [...new Set(OWNED.filter((o) => !o.file).map((o) => o.because!))] };
  });
  // After reading, in its own transaction: others may be writing to the history meanwhile.
  await db.transaction((tx) => appendAudit(tx, { actor: `owner:${seller.code}`, action: "data.exported", entityType: "seller", entityId: sellerId, payload: { files: all.tables.length, proofs: all.proofs.length }, at }));
  return all;
}

async function confirmOwner(tx: Db, sellerId: number, pin: string) {
  const row = (await tx.query<{ code: string; hash: string | null }>("select code, owner_pin_hash as hash from sellers where id = $1 for update", [sellerId])).rows[0];
  return row && verifyPin(pin, row.hash) ? row : null;
}

const lastExport = async (db: Db, sellerId: number) => (await db.query<{ at: Date }>(
  "select at from audit_log where entity_type = 'seller' and entity_id = $1::text and action = 'data.exported' order by seq desc limit 1", [String(sellerId)])).rows[0]?.at ?? null;
const openRequest = async (db: Db, sellerId: number) => (await db.query<{ requestedAt: Date; executeAfter: Date }>(
  `select requested_at as "requestedAt", execute_after as "executeAfter" from deletion_requests where seller_id = $1 and cancelled_at is null and done_at is null`, [sellerId])).rows[0] ?? null;

/** For the owner's page. */
export async function getDataControls(db: Db, sellerId: number) {
  const n = await countBusiness(db, sellerId);
  const lastBackup = (await db.query<{ at: Date }>("select max(taken_at) as at from backups")).rows[0]!.at;
  return {
    stored: {
      buyers: n.buyers!, bills: n.invoices!, payments: n.offline_payments! + n.invoice_gateway_payments!, proofs: n.delivery_evidence! + n.payment_proofs!,
      messages: n.reminder_messages!, calls: n.voice_calls!, team: n.members!,
    },
    lastBackup,
    downloadedAt: await lastExport(db, sellerId),
    deletion: await openRequest(db, sellerId),
    waitDays: DELETION_WAIT_DAYS,
    backupsKeptDays: BACKUPS_KEPT_DAYS,
  };
}

/** For every page of the business: is anything about its records out of the ordinary? */
export async function dataNotices(db: Db, sellerId: number) {
  const restored = (await db.query<{ at: Date }>("select taken_at as at from restores where released_at is null")).rows[0]?.at ?? null;
  return { deletionOn: (await openRequest(db, sellerId))?.executeAfter ?? null, restoredFrom: restored };
}

/** Books a deletion. Nothing is removed until the wait is over and an operator carries it out. Null when the PIN is wrong. */
export async function requestDeletion(db: Db, sellerId: number, pin: string, code: string, at: Date): Promise<{ executeAfter: Date } | null> {
  return db.transaction(async (tx) => {
    const seller = await confirmOwner(tx, sellerId, pin);
    if (!seller) return null;
    if (code.trim().toUpperCase() !== seller.code) throw new RuleError("Type your own business code to confirm.");
    const open = await openRequest(tx, sellerId);
    if (open) return { executeAfter: new Date(open.executeAfter) };
    const saved = await lastExport(tx, sellerId);
    if (!saved || at.getTime() - new Date(saved).getTime() > DOWNLOAD_WITHIN_DAYS * DAY) throw new RuleError("Download your records first. You need them for your accounts and taxes.");
    const executeAfter = new Date(at.getTime() + DELETION_WAIT_DAYS * DAY);
    await tx.query("insert into deletion_requests (seller_id, requested_at, execute_after) values ($1, $2, $3)", [sellerId, at, executeAfter]);
    await appendAudit(tx, { actor: `owner:${seller.code}`, action: "data.deletion_requested", entityType: "seller", entityId: sellerId, payload: { executeAfter }, at });
    return { executeAfter };
  });
}

/** Any owner may stop it: keeping records is the safe choice. */
export async function cancelDeletion(db: Db, sellerId: number, actor: string, at: Date) {
  await db.transaction(async (tx) => {
    const r = await tx.query("update deletion_requests set cancelled_at = $2 where seller_id = $1 and cancelled_at is null and done_at is null returning id", [sellerId, at]);
    if (!r.rows.length) throw new RuleError("There is no deletion to cancel.");
    await appendAudit(tx, { actor, action: "data.deletion_cancelled", entityType: "seller", entityId: sellerId, payload: {}, at });
  });
}

export interface OpenDeletion { id: number; sellerId: number; code: string; name: string; executeAfter: Date }
export async function listDeletions(db: Db): Promise<OpenDeletion[]> {
  return (await db.query<OpenDeletion>(
    `select r.id::int, r.seller_id::int as "sellerId", s.code, s.legal_name as name, r.execute_after as "executeAfter"
       from deletion_requests r join sellers s on s.id = r.seller_id where r.cancelled_at is null and r.done_at is null order by r.execute_after`)).rows;
}

/** Removes every row of one business and empties its entry. The code stays taken, so old history can never be read as someone else's. */
export async function eraseBusiness(tx: Db, sellerId: number, at: Date): Promise<Record<string, number>> {
  const removed: Record<string, number> = {};
  for (const o of OWNED) removed[o.table] = (await tx.query<{ n: number }>(`with gone as (delete from ${o.table} where ${o.where} returning 1) select count(*)::int as n from gone`, [sellerId])).rows[0]!.n;
  await tx.query(
    `update sellers set legal_name = 'Deleted business', owner_name = null, gstin = null, udyam_number = null, city = '', state = '', reply_to_email = null,
       email_reminders = false, briefing_enabled = false, setup_answers = null, rules_approved_at = null, owner_tour_role = null,
       owner_pin_hash = null, recovery_hash = null, session_version = session_version + 1 where id = $1`, [sellerId]);
  await appendAudit(tx, { actor: "operator", action: "data.deleted", entityType: "seller", entityId: sellerId, payload: { removed }, at });
  return removed;
}

/** For the operator, so its refusals are in English. Carries out a request, all of it or none. Every reason not to is checked again here, under a lock. */
export async function executeDeletion(db: Db, requestId: number, code: string, gateway: PaymentGateway, at: Date) {
  return db.transaction(async (tx) => {
    const r = (await tx.query<{ seller: number; code: string; due: Date; closed: boolean }>(
      `select r.seller_id::int as seller, s.code, r.execute_after as due, r.cancelled_at is not null or r.done_at is not null as closed
         from deletion_requests r join sellers s on s.id = r.seller_id where r.id = $1 for update of r, s`, [requestId])).rows[0];
    if (!r) throw new Error("Deletion request not found");
    if (r.closed) throw new Error("This request was cancelled or already carried out.");
    if (r.code !== code) throw new Error("The business code does not match this request.");
    if (new Date(r.due) > at) throw new Error(`The owner can still cancel until ${new Date(r.due).toISOString()}.`);
    if (!(await tx.query("select 1 from backups where taken_at > $1::timestamptz - interval '24 hours'", [at])).rows.length) {
      throw new Error("Take a backup first (npm run data -- backup), so a mistake can be put right.");
    }
    if ((await tx.query(`select 1 from voice_calls where state = 'dialing' and ${ownBill}`, [r.seller])).rows.length) throw new Error("A call is in progress. Try again later.");
    if ((await tx.query("select 1 from invoice_payment_links where seller_id = $1 and status in ('created', 'partially_paid') and unconfirmed_since is not null", [r.seller])).rows.length) {
      throw new Error("A payment is not confirmed yet. Settle it with the payment company first.");
    }
    const bills = (await tx.query<{ id: number }>("select id::int from invoices where seller_id = $1", [r.seller])).rows.map((b) => b.id);
    await stopOpenLinks(tx, gateway, r.seller, bills, at); // nobody can pay a business that is gone
    const removed = await eraseBusiness(tx, r.seller, at);
    await tx.query("update deletion_requests set done_at = $2, removed = $3 where id = $1", [requestId, at, JSON.stringify(removed)]);
    return removed;
  });
}

/** A deletion that a restore must carry out again when the backup is older. Kept beside the backups. No personal details. */
export interface DeletedBusiness { sellerId: number; code: string; createdAt: string; doneAt: string }
export async function listDeleted(db: Db): Promise<DeletedBusiness[]> {
  return (await db.query<{ sellerId: number; code: string; createdAt: Date; doneAt: Date }>(
    `select s.id::int as "sellerId", s.code, s.created_at as "createdAt", r.done_at as "doneAt" from deletion_requests r join sellers s on s.id = r.seller_id where r.done_at is not null order by r.id`)).rows
    .map((d) => ({ ...d, createdAt: new Date(d.createdAt).toISOString(), doneAt: new Date(d.doneAt).toISOString() }));
}
