/** M17: saves invoices read from any Excel or Tally file (see core tableImport.ts for how it is read). */
import { createHash } from "node:crypto";
import { buyerNameKey, type ImportMapping, type ImportOptions, type ImportRow, type ParsedTable, type RejectedRow } from "@rinmukti/core";
import { otherNames } from "./buyerDetails";
import type { Db } from "./client";
import { ingestParsed, type InvoiceIntakeResult } from "./invoices";
import { loadSellerSettings } from "./loadSettings";

const CODE_CHARS = 20;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** A stable code for a buyer the file knows only by name: the same name always gives the same code. */
function codeFromName(name: string): string {
  const key = buyerNameKey(name);
  const ascii = key.replace(/[^A-Z0-9]/g, "");
  return ascii === key && ascii.length <= CODE_CHARS ? ascii : `${ascii.slice(0, CODE_CHARS) || "BUYER"}-${sha256(key).slice(0, 6).toUpperCase()}`;
}

export type ResolvedRow = ImportRow & { buyer_code: string };
interface KnownBuyer { buyer_code: string; name: string; phone: string | null }

/** Finds each row's buyer by code, else by name, else by a name they had before. Two saved buyers with one name: the row is left out, not guessed. */
export async function resolveBuyers(db: Db, sellerId: number, parsed: ParsedTable) {
  const known = (await db.query<KnownBuyer>("select buyer_code, name, phone from buyers where seller_id = $1", [sellerId])).rows;
  const byCode = new Map(known.map((b) => [b.buyer_code, b]));
  const byName = new Map<string, KnownBuyer[]>();
  for (const b of known) byName.set(buyerNameKey(b.name), [...(byName.get(buyerNameKey(b.name)) ?? []), b]);

  // An earlier name counts only when no buyer is called that now.
  const before = new Map<string, KnownBuyer[]>();
  for (const o of await otherNames(db, sellerId)) {
    const key = buyerNameKey(o.name), b = byCode.get(o.code)!, list = before.get(key) ?? [];
    if (!byName.has(key) && !list.includes(b)) before.set(key, [...list, b]);
  }

  const rows: ResolvedRow[] = [];
  const rejected: RejectedRow[] = [...parsed.rejected];
  for (const r of parsed.rows) {
    const key = buyerNameKey(r.buyer_name);
    const generated = codeFromName(r.buyer_name);
    const same = byName.get(key) ?? before.get(key) ?? [];
    let code: string;
    if (r.buyer_code) {
      // First uploaded by name only, now with a code: still the same buyer.
      code = !byCode.has(r.buyer_code) && byCode.has(generated) && same.includes(byCode.get(generated)!) ? generated : r.buyer_code;
    } else if (same.length === 1) {
      code = same[0]!.buyer_code;
    } else if (same.length > 1) {
      rejected.push({ rowNumber: r.rowNumber, reason: `Buyer name: ${same.length} of your buyers are called "${r.buyer_name}"; add a buyer code column`, raw: { invoice_number: r.invoice_number, buyer_name: r.buyer_name } });
      continue;
    } else {
      const holder = byCode.get(generated);
      code = holder && buyerNameKey(holder.name) !== key ? `${generated.slice(0, CODE_CHARS)}-${sha256(key).slice(0, 6).toUpperCase()}` : generated;
    }
    rows.push({ ...r, buyer_code: code });
  }
  rejected.sort((a, b) => a.rowNumber - b.rowNumber);
  return { rows, rejected, byCode };
}

export interface ImportPreview {
  ready: number;
  /** Still owed on the bills that will be saved, to compare with the total in the owner's books. */
  pendingTotal: number;
  newBills: number;
  knownBills: number;
  alreadyPaid: number;
  newBuyers: number;
  buyersWithoutPhone: string[];
  /** Open bills saved earlier that this file does not mention: perhaps paid outside Rinmukti. */
  openNotInFile: { count: number; amount: number };
  rejected: Array<{ rowNumber: number; reason: string }>;
  sample: Array<{ invoiceNumber: string; buyerName: string; invoiceDate: string; dueDate: string; amount: number; pending: number }>;
}

/** What an import would do. Changes nothing. */
export async function previewImport(db: Db, sellerId: number, parsed: ParsedTable): Promise<ImportPreview> {
  const { rows, rejected, byCode } = await resolveBuyers(db, sellerId, parsed);
  const saved = (await db.query<{ invoice_number: string; status: string; owed: string }>(
    "select invoice_number, status::text as status, (amount - amount_paid)::text as owed from invoices where seller_id = $1",
    [sellerId],
  )).rows;
  const status = new Map(saved.map((s) => [s.invoice_number, s.status]));
  const closed = (s: string | undefined) => s === "paid" || s === "written_off";
  const inFile = new Set([...rows.map((r) => r.invoice_number)]);
  const missing = saved.filter((s) => !closed(s.status) && !inFile.has(s.invoice_number));
  const live = rows.filter((r) => !closed(status.get(r.invoice_number)));
  const hasPhone = new Set(live.filter((r) => r.buyer_phone).map((r) => r.buyer_code));
  const codes = [...new Set(live.map((r) => r.buyer_code))];
  const nameOf = new Map(live.map((r) => [r.buyer_code, r.buyer_name]));
  const owed = (r: ImportRow) => r.amount - r.amount_paid;
  return {
    ready: live.length,
    pendingTotal: Math.round(live.reduce((s, r) => s + owed(r), 0) * 100) / 100,
    newBills: live.filter((r) => !status.has(r.invoice_number)).length,
    knownBills: live.filter((r) => status.has(r.invoice_number)).length,
    alreadyPaid: rows.length - live.length,
    newBuyers: codes.filter((c) => !byCode.has(c)).length,
    buyersWithoutPhone: codes.filter((c) => !hasPhone.has(c) && !byCode.get(c)?.phone).map((c) => nameOf.get(c)!),
    openNotInFile: { count: missing.length, amount: missing.reduce((s, m) => s + Number(m.owed), 0) },
    rejected: rejected.map(({ rowNumber, reason }) => ({ rowNumber, reason })),
    sample: live.slice(0, 5).map((r) => ({
      invoiceNumber: r.invoice_number, buyerName: r.buyer_name, invoiceDate: r.invoice_date, dueDate: r.due_date, amount: r.amount, pending: owed(r),
    })),
  };
}

/** Saves the file in one transaction, with the same guarantees as ingestInvoiceCsv. */
export async function importInvoices(
  db: Db,
  sellerId: number,
  file: { name: string; sha256: string; createOnly?: boolean },
  parsed: ParsedTable,
  asOf: string,
  actor?: string,
): Promise<InvoiceIntakeResult> {
  const { rows, rejected } = await resolveBuyers(db, sellerId, parsed);
  const { writtenTerms } = (await loadSellerSettings(db, sellerId)).billing;
  const agreed = writtenTerms ? rows.map((r) => ({ ...r, agreed_due_date: r.agreed_due_date ?? r.due_date })) : rows;
  return ingestParsed(db, sellerId, file, { rows: agreed, rejected, totalRows: parsed.totalRows }, asOf, actor);
}

const signature = (headers: string[]) => sha256(JSON.stringify(headers.map((h) => h.trim().toLowerCase())));

export async function loadImportLayout(db: Db, sellerId: number, headers: string[]): Promise<{ mapping: ImportMapping; options: ImportOptions } | null> {
  const r = (await db.query<{ mapping: ImportMapping | string; options: ImportOptions | string }>(
    "select mapping, options from import_layouts where seller_id = $1 and signature = $2",
    [sellerId, signature(headers)],
  )).rows[0];
  const json = <T>(v: T | string) => (typeof v === "string" ? (JSON.parse(v) as T) : v);
  return r ? { mapping: json(r.mapping), options: json(r.options) } : null;
}

export async function saveImportLayout(db: Db, sellerId: number, headers: string[], mapping: ImportMapping, options: ImportOptions): Promise<void> {
  await db.query(
    `insert into import_layouts (seller_id, signature, mapping, options) values ($1, $2, $3, $4)
     on conflict (seller_id, signature) do update set mapping = excluded.mapping, options = excluded.options, updated_at = now()`,
    [sellerId, signature(headers), JSON.stringify(mapping), JSON.stringify(options)],
  );
}
