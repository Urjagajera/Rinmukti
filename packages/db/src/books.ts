/**
 * M61: a business's own accounting software, read one way. A read is stored whole or not at all, then compared with
 * the bills here every time it is looked at. New bills and payments are taken by themselves once the owner has checked
 * the first import. Anything that would overwrite what a person did here waits for a person.
 */
import { createHash } from "node:crypto";
import {
  bookNumber, compareBill, istDate, parseBooks, type BookBill, type BookVerdict, type ParsedTable, type SavedBill,
} from "@rinmukti/core";
import { appendAudit } from "./audit";
import { holdRenames } from "./buyerDetails";
import type { Db } from "./client";
import { NotFoundError, RuleError } from "./errors";
import { importInvoices, resolveBuyers, type ResolvedRow } from "./invoiceImport";
import { loadSellerSettings } from "./loadSettings";
import { lockBusiness } from "./lockBusiness";
import { lockTeam, type By } from "./members";
import { correctBill } from "./ownerBills";
import type { PaymentGateway } from "./payments";

export type BookSource = "tally" | "zoho" | "practice";
export type BookProblem = "access" | "busy" | "unreachable" | "unreadable" | "empty" | "too_many";
export const BOOK_NAMES: Record<BookSource, string> = { tally: "Tally", zoho: "Zoho Books", practice: "Practice books" };

export interface BookConnection {
  id: number; sellerId: number; source: BookSource; account: string | null; accountId: string | null;
  choices: Array<{ id: string; name: string }> | null; secret: string | null; createdAt: Date; approvedAt: Date | null; pausedAt: Date | null;
  triedAt: Date | null; problem: BookProblem | null; snapshot: BookBill[] | null; snapshotAt: Date | null; reads: number;
}
const COLUMNS = `id::int, seller_id::int as "sellerId", source, account, account_id as "accountId", choices, secret, created_at as "createdAt", approved_at as "approvedAt",
  paused_at as "pausedAt", tried_at as "triedAt", problem, snapshot, snapshot_at as "snapshotAt", reads`;
const json = <T>(v: T | string | null) => (typeof v === "string" ? (JSON.parse(v) as T) : v);
const read = (r: BookConnection): BookConnection => ({ ...r, choices: json(r.choices), snapshot: json(r.snapshot) });

export async function getBookConnection(db: Db, sellerId: number, source: BookSource): Promise<BookConnection | null> {
  const r = (await db.query<BookConnection>(`select ${COLUMNS} from book_connections where seller_id = $1 and source = $2`, [sellerId, source])).rows[0];
  return r ? read(r) : null;
}
export async function bookConnectionByKey(db: Db, digest: string): Promise<BookConnection | null> {
  const r = (await db.query<BookConnection>(`select ${COLUMNS} from book_connections where source = 'tally' and secret = $1`, [digest])).rows[0];
  return r ? read(r) : null;
}
/** Connections the server reads by itself, longest ago first. Tally sends its own. */
export async function dueBookConnections(db: Db, before: Date): Promise<BookConnection[]> {
  return (await db.query<BookConnection>(
    `select ${COLUMNS} from book_connections where source = 'zoho' and account_id is not null and approved_at is not null and paused_at is null
        and problem is distinct from 'access' and (tried_at is null or tried_at <= $1) order by tried_at nulls first limit 20`, [before])).rows.map(read);
}

const audit = (tx: Db, sellerId: number, actor: string, action: string, source: BookSource, at: Date, more: object = {}) =>
  appendAudit(tx, { actor, action: `books.${action}`, entityType: "seller", entityId: sellerId, payload: { source, ...more }, at });

/** Connects, or gives an existing connection new access. A different company in the books starts again with a first check. */
export async function connectBooks(
  db: Db, sellerId: number, source: BookSource,
  to: { account: string | null; accountId?: string | null; choices?: BookConnection["choices"]; secret: string | null }, by: By, at: Date,
) {
  await db.transaction(async (tx) => {
    await lockTeam(tx, sellerId, by); // a sign-in that ended a moment ago cannot leave a connection behind
    await lockBusiness(tx, sellerId);
    const other = (await tx.query<{ source: BookSource }>("select source from book_connections where seller_id = $1 and source <> $2", [sellerId, source])).rows[0];
    if (other) throw new RuleError(`Disconnect ${BOOK_NAMES[other.source]} first. Bills come from one place, so nothing is counted twice.`);
    const old = await getBookConnection(tx, sellerId, source);
    const same = old && old.account === to.account && (old.accountId ?? null) === (to.accountId ?? null);
    if (old && !same) await tx.query("delete from book_connections where id = $1", [old.id]);
    await tx.query(
      `insert into book_connections (seller_id, source, account, account_id, choices, secret, created_at) values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (seller_id, source) do update set secret = excluded.secret, choices = excluded.choices, problem = null, tried_at = null`,
      [sellerId, source, to.account, to.accountId ?? null, to.choices ? JSON.stringify(to.choices) : null, to.secret, at]);
    await audit(tx, sellerId, by.actor, "connected", source, at, { account: to.account });
  });
}

export async function chooseBookAccount(db: Db, sellerId: number, id: string, by: By, at: Date) {
  await db.transaction(async (tx) => {
    await lockTeam(tx, sellerId, by);
    await lockBusiness(tx, sellerId);
    const c = await getBookConnection(tx, sellerId, "zoho");
    const chosen = c?.choices?.find((x) => x.id === id);
    if (!c || !chosen) throw new NotFoundError("Choose one of the listed organizations.");
    await tx.query("update book_connections set account = $2, account_id = $3, choices = null where id = $1", [c.id, chosen.name, chosen.id]);
    await audit(tx, sellerId, by.actor, "account_chosen", "zoho", at, { account: chosen.name });
  });
}

export async function pauseBooks(db: Db, sellerId: number, source: BookSource, paused: boolean, by: By, at: Date) {
  await db.transaction(async (tx) => {
    await lockTeam(tx, sellerId, by);
    const r = await tx.query("update book_connections set paused_at = $3 where seller_id = $1 and source = $2 returning id", [sellerId, source, paused ? at : null]);
    if (!r.rows.length) throw new NotFoundError("Your books are not connected.");
    await audit(tx, sellerId, by.actor, paused ? "paused" : "resumed", source, at);
  });
}

/** The bills stay. The access, the last read and the choices go. Gives back what it removed, so access can be ended at the other side too. */
export async function disconnectBooks(db: Db, sellerId: number, source: BookSource, by: By, at: Date): Promise<{ secret: string | null }> {
  return db.transaction(async (tx) => {
    await lockTeam(tx, sellerId, by);
    const r = (await tx.query<{ secret: string | null }>("delete from book_connections where seller_id = $1 and source = $2 returning secret", [sellerId, source])).rows[0];
    if (!r) throw new NotFoundError("Your books are not connected.");
    await audit(tx, sellerId, by.actor, "disconnected", source, at);
    return r;
  });
}

/**
 * Whoever could connect the books has lost access or changed their PIN, so they may have connected books of their own.
 * The Tally helper's key stops, and Zoho Books is not read until an owner has looked and pressed Resume.
 */
export async function holdBooks(tx: Db, sellerId: number, at: Date) {
  await tx.query("update book_connections set secret = null, problem = 'access' where seller_id = $1 and source = 'tally'", [sellerId]);
  await tx.query("update book_connections set paused_at = coalesce(paused_at, $2) where seller_id = $1 and source = 'zoho'", [sellerId, at]);
}

/** A read that did not work. What was read before stays in use. */
export async function bookProblem(db: Db, connectionId: number, problem: BookProblem, at: Date) {
  await db.query("update book_connections set problem = $2, tried_at = $3 where id = $1", [connectionId, problem, at]);
}

export interface BookDifference {
  kind: Exclude<BookVerdict, "new" | "update" | "same"> | "missing" | "renumbered";
  sourceId: string; billId: number; number: string; buyerName: string;
  here: { date: string; due: string; amount: number; owed: number };
  /** Null when the bill is no longer in the books. total is null when the books only gave what is owed. */
  books: { number: string; buyerName: string; date: string; due: string; total: number | null; owed: number } | null;
  /** Names this difference. Another change in the books gives another mark, so it is shown again. */
  mark: string;
  /** What the owner can press besides leaving it as it is. */
  can: "use-books" | "mark-paid" | null;
}

interface Compared {
  parsed: ParsedTable;
  safe: ResolvedRow[];
  fresh: number; paid: number; same: number;
  differences: BookDifference[];
  rejected: Array<{ number: string; buyerName: string; reason: string }>;
  owedInBooks: number;
  /** Buyers the books call something new, seen on bills already linked to them. */
  renames: Array<{ code: string; name: string }>;
}

type Saved = SavedBill & { id: number; number: string; buyerName: string; acceptance: string; agreed: string | null };

async function compare(db: Db, c: BookConnection): Promise<Compared> {
  const bills = c.snapshot ?? [];
  const { creditDays, language } = (await loadSellerSettings(db, c.sellerId)).billing;
  const parsed = parseBooks(bills, { ...(creditDays !== null ? { creditDays } : {}), ...(language ? { language } : {}) });
  const { rows, rejected, byCode } = await resolveBuyers(db, c.sellerId, parsed);
  const saved = new Map((await db.query<Saved>(
    `select i.id::int, i.invoice_number as number, b.buyer_code as "buyerCode", b.name as "buyerName", i.invoice_date::text as date, i.due_date::text as due,
            i.acceptance_date::text as acceptance, i.agreed_due_date::text as agreed, (i.amount * 100)::float8 as amount, (i.amount_paid * 100)::float8 as paid, i.status::text as status,
            coalesce((select sum(p.amount) * 100 from invoice_payments p where p.invoice_id = i.id and p.source <> 'books_import'), 0)::float8 as recorded
       from invoices i join buyers b on b.id = i.buyer_id where i.seller_id = $1`, [c.sellerId])).rows.map((s) => [s.number, s]));
  const known = new Map((await db.query<{ id: string; number: string; kept: string | null }>(
    "select source_id as id, invoice_number as number, kept from book_bills where connection_id = $1", [c.id])).rows.map((k) => [k.id, k]));

  const out: Compared = {
    parsed, safe: [], fresh: 0, paid: 0, same: 0, differences: [], owedInBooks: 0, renames: [],
    rejected: rejected.map((r) => { const b = bills[r.rowNumber - 2]; return { number: b?.number ?? "", buyerName: b?.buyer ?? "", reason: r.reason }; }),
  };
  const differ = (kind: BookDifference["kind"], sourceId: string, s: Saved, r: ResolvedRow | null) => {
    const books = r && { number: r.invoice_number, buyerName: r.buyer_name, date: r.invoice_date, due: r.due_date, total: r.pendingOnly ? null : r.amount, owed: Math.round((r.amount - r.amount_paid) * 100) / 100 };
    const mark = createHash("sha256").update(JSON.stringify([kind, books])).digest("hex").slice(0, 16);
    if (known.get(sourceId)?.kept === mark) { out.same++; return; }
    const open = s.status === "open" || s.status === "part_paid";
    out.differences.push({
      kind, sourceId, billId: s.id, number: s.number, buyerName: s.buyerName, books, mark,
      here: { date: s.date, due: s.due, amount: s.amount / 100, owed: (s.amount - s.paid) / 100 },
      can: kind === "details" && open && !(r!.pendingOnly && r!.amount * 100 > s.amount) ? "use-books" : kind === "missing" && open ? "mark-paid" : null,
    });
  };

  // A name nobody here has, on bills that all belong to one buyer whose saved name is gone from the books: that buyer was renamed.
  const inBooks = new Set(rows.map((r) => r.buyer_code));
  const owners = new Map<string, Set<string>>();
  for (const r of rows) {
    const s = saved.get(known.get(bills[r.rowNumber - 2]!.id)?.number ?? "");
    if (s && !byCode.has(r.buyer_code) && !inBooks.has(s.buyerCode)) owners.set(r.buyer_code, (owners.get(r.buyer_code) ?? new Set()).add(s.buyerCode));
  }
  for (const r of rows) {
    const codes = [...(owners.get(r.buyer_code) ?? [])];
    if (codes.length !== 1) continue;
    r.buyer_code = codes[0]!;
    if (!out.renames.some((x) => x.code === r.buyer_code)) out.renames.push({ code: r.buyer_code, name: r.buyer_name });
  }

  for (const r of rows) {
    const bill = bills[r.rowNumber - 2]!;
    out.owedInBooks += Math.round((r.amount - r.amount_paid) * 100);
    const before = known.get(bill.id);
    const renamed = before && before.number !== r.invoice_number ? saved.get(before.number) : undefined;
    if (renamed) { differ("renumbered", bill.id, renamed, r); continue; }
    const s = saved.get(r.invoice_number);
    const verdict = compareBill(s, r);
    if (verdict === "same") out.same++;
    else if (verdict === "new" || verdict === "update") {
      out[verdict === "new" ? "fresh" : "paid"]++;
      // Dates the owner set here stay: the books do not have them.
      out.safe.push(s ? { ...r, acceptance_date: s.acceptance, ...(s.agreed ? { agreed_due_date: s.agreed } : {}) } : r);
    } else differ(verdict, bill.id, s!, r);
  }
  // Seen in the books before, still unpaid here, and gone from them now. A bill with a problem in the books is not gone.
  const present = new Set(bills.flatMap((b) => [b.id, bookNumber(b)]));
  for (const k of known.values()) {
    const s = saved.get(k.number);
    if (s && s.status !== "paid" && s.status !== "written_off" && !present.has(k.id) && !present.has(k.number)) differ("missing", k.id, s, null);
  }
  out.owedInBooks /= 100;
  return out;
}

export interface BooksView {
  source: BookSource; account: string | null; choices: BookConnection["choices"];
  approved: boolean; paused: boolean; problem: BookProblem | null; triedAt: Date | null; readAt: Date | null;
  /** Absent until a first complete read. */
  latest: { bills: number; owedInBooks: number; fresh: number; paid: number; same: number; differences: BookDifference[]; rejected: Compared["rejected"]; sample: Array<{ number: string; buyerName: string; due: string; owed: number }> } | null;
}

export async function getBooks(db: Db, sellerId: number): Promise<BooksView | null> {
  const r = (await db.query<BookConnection>(`select ${COLUMNS} from book_connections where seller_id = $1 order by id limit 1`, [sellerId])).rows[0];
  if (!r) return null;
  const c = read(r);
  const x = c.snapshot && (await compare(db, c));
  return {
    source: c.source, account: c.account, choices: c.choices, approved: !!c.approvedAt, paused: !!c.pausedAt, problem: c.problem, triedAt: c.triedAt, readAt: c.snapshotAt,
    latest: x && {
      bills: c.snapshot!.length, owedInBooks: x.owedInBooks, fresh: x.fresh, paid: x.paid, same: x.same, differences: x.differences, rejected: x.rejected,
      sample: x.safe.slice(0, 5).map((s) => ({ number: s.invoice_number, buyerName: s.buyer_name, due: s.due_date, owed: s.amount - s.amount_paid })),
    },
  };
}

export interface BooksResult { added: number; updated: number; waiting: number; leftOut: number; review: boolean }

/**
 * Keeps one complete read, then takes what is safe. Null when the connection was removed, replaced or paused while
 * the books were being read. Stopping halfway loses nothing: the same read, or the next, takes what is left.
 */
export async function saveBooks(db: Db, c: Pick<BookConnection, "id" | "secret">, bills: BookBill[], at: Date): Promise<BooksResult | null> {
  const now = (await db.query<BookConnection>(
    `update book_connections set snapshot = $2, snapshot_at = $3, tried_at = $3, problem = null, reads = reads + 1
      where id = $1 and paused_at is null and secret is not distinct from $4 returning ${COLUMNS}`, [c.id, JSON.stringify(bills), at, c.secret])).rows[0];
  if (!now) return null;
  return now.approvedAt ? take(db, read(now), `system:${now.source}`, at) : { added: 0, updated: 0, waiting: 0, leftOut: 0, review: true };
}

async function take(db: Db, c: BookConnection, actor: string, at: Date): Promise<BooksResult> {
  const x = await compare(db, c);
  let added = 0, updated = 0;
  await holdRenames(db, c.sellerId, x.renames, BOOK_NAMES[c.source]);
  if (x.safe.length) {
    const sha256 = createHash("sha256").update(JSON.stringify([c.source, x.safe])).digest("hex");
    const r = await importInvoices(db, c.sellerId, { name: BOOK_NAMES[c.source], sha256 }, { ...x.parsed, rows: x.safe, rejected: [], totalRows: x.safe.length }, istDate(at), actor);
    added = r.invoicesCreated; updated = r.invoicesUpdated;
  }
  // Not a number that belongs to another buyer's bill here. A renumbered bill keeps its old link until someone looks.
  const followed = c.snapshot!.filter((b) => !x.differences.some((d) => d.kind === "buyer" && d.sourceId === b.id));
  await db.query(
    `insert into book_bills (connection_id, source_id, invoice_number)
     select $1, s.id, s.number from unnest($2::text[], $3::text[]) as s(id, number)
      where exists (select 1 from book_connections where id = $1) and exists (select 1 from invoices where seller_id = $4 and invoice_number = s.number)
     on conflict do nothing`,
    [c.id, followed.map((b) => b.id), followed.map(bookNumber), c.sellerId]);
  return { added, updated, waiting: x.differences.length, leftOut: x.rejected.length, review: false };
}

/** The owner has compared the first import with the books. From now on new bills and payments are taken by themselves. */
export async function approveBooks(db: Db, sellerId: number, source: BookSource, by: By, at: Date): Promise<BooksResult> {
  await db.transaction(async (tx) => {
    await lockTeam(tx, sellerId, by);
    const r = await tx.query("update book_connections set approved_at = $3 where seller_id = $1 and source = $2 and snapshot is not null and approved_at is null returning id", [sellerId, source, at]);
    if (!r.rows.length) throw new RuleError("There is no first import to approve.");
    await audit(tx, sellerId, by.actor, "approved", source, at);
  });
  return take(db, (await getBookConnection(db, sellerId, source))!, by.actor, at);
}

export type BookChoice = "keep" | "use-books" | "mark-paid";

/** One difference, settled by a person. `mark` is what they were shown, so a newer change is never accepted unseen. */
export async function settleDifference(
  db: Db, gateway: PaymentGateway, sellerId: number, source: BookSource, input: { sourceId: string; mark: string; choice: BookChoice; paidOn?: string }, actor: string, at: Date,
) {
  const c = await getBookConnection(db, sellerId, source);
  const d = c && (await compare(db, c)).differences.find((x) => x.sourceId === input.sourceId && x.mark === input.mark);
  if (!c || !d) throw new RuleError("This has changed since you opened the page. Look at it again.");
  const today = istDate(at);
  if (input.choice === "keep") {
    await db.transaction(async (tx) => {
      await tx.query(
        `insert into book_bills (connection_id, source_id, invoice_number, kept) values ($1, $2, $3, $4)
         on conflict (connection_id, source_id) do update set kept = excluded.kept`, [c.id, d.sourceId, d.number, d.mark]);
      await appendAudit(tx, { actor, action: "books.kept", entityType: "invoice", entityId: d.billId, payload: { source, kind: d.kind, books: d.books }, at });
    });
    return;
  }
  if (input.choice !== d.can) throw new RuleError("Change this on the bill's own page.");
  if (d.can === "use-books") {
    // The same correction as by hand: it cancels an open payment link, moves reminders and keeps the reason.
    await correctBill(db, gateway, sellerId, d.billId, { invoiceDate: d.books!.date, dueDate: d.books!.due, amount: d.books!.total ?? d.here.amount, reason: `Changed to match ${BOOK_NAMES[source]}` }, today, actor, at);
    return;
  }
  const paidOn = input.paidOn ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || paidOn > today || paidOn < d.here.date) throw new RuleError("Enter the date it was paid, from the bill date up to today.");
  const row = (await db.query<{ code: string; acceptance: string; agreed: string | null }>(
    "select b.buyer_code as code, i.acceptance_date::text as acceptance, i.agreed_due_date::text as agreed from invoices i join buyers b on b.id = i.buyer_id where i.id = $1", [d.billId])).rows[0]!;
  await importInvoices(db, sellerId, { name: BOOK_NAMES[source], sha256: createHash("sha256").update(`settled:${d.billId}:${paidOn}`).digest("hex") }, {
    rows: [{
      rowNumber: 2, invoice_number: d.number, buyer_code: row.code, buyer_name: d.buyerName, invoice_date: d.here.date, due_date: d.here.due,
      acceptance_date: row.acceptance, ...(row.agreed ? { agreed_due_date: row.agreed } : {}), amount: d.here.amount, amount_paid: d.here.amount, paid_on: paidOn, disputed: false,
    }], rejected: [], totalRows: 1, ignored: 0, badPhones: 0,
  }, today, actor);
}

/**
 * Practice: made-up books for the demo business, so the page can be tried without an account. They repeat its own unpaid
 * bills. The second read has a new bill, a payment, a changed total and a bill that is gone.
 */
export async function practiceBooks(db: Db, c: BookConnection, today: string): Promise<BookBill[]> {
  if (c.snapshot && c.reads > 1) return c.snapshot;
  const rows = (await db.query<{ number: string; buyer: string; date: string; due: string; total: string; pending: string }>(
    `select i.invoice_number as number, b.name as buyer, i.invoice_date::text as date, i.due_date::text as due, i.amount::text as total, (i.amount - i.amount_paid)::text as pending
       from invoices i join buyers b on b.id = i.buyer_id where i.seller_id = $1 and i.status = 'open' and i.amount_paid = 0 order by i.id limit 12`, [c.sellerId])).rows;
  const bills: BookBill[] = rows.map((r) => ({ id: `practice-${r.number}`, ...r }));
  const [first] = bills;
  if (!first || c.reads === 0) return bills;
  const [, part, changed] = bills;
  if (part) part.pending = (Number(part.total) / 2).toFixed(2);
  if (changed) changed.total = changed.pending = (Number(changed.total) + 500).toFixed(2);
  return [...bills.slice(1), { id: "practice-new", number: "PRACTICE-1", buyer: first.buyer, date: today, due: today, total: "12500.00", pending: "12500.00" }];
}
