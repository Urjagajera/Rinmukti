/**
 * Turns the table an owner exports from Tally, Busy, Vyapar or Excel into invoice rows.
 *
 * Real exports have title lines, totals, their own column names, dates such as 1-Apr-26 and amounts such
 * as "1,23,456.00 Dr". Columns are guessed from their names; the owner checks and corrects the guess.
 * Rule: when a value could be read two ways and the wrong reading would chase a buyer wrongly, the row is
 * left out with a reason instead of being guessed.
 */
import { LANGUAGES, normaliseInvoiceNumber, addDays, type RejectedRow } from "./common";
import type { InvoiceRow } from "./invoiceIntake";

/** What a column can hold, with the names it goes by (letters and digits only, best name first). */
const FIELDS = {
  invoice_number: { label: "Bill number", names: ["invoicenumber", "invoiceno", "invno", "billno", "billnumber", "refno", "refnumber", "billrefno", "referenceno", "vchno", "voucherno", "vouchernumber", "documentno", "docno", "billref", "invoice", "bill"] },
  buyer_name: { label: "Buyer name", names: ["buyername", "partyname", "partysname", "nameofparty", "customername", "clientname", "ledgername", "partyledgername", "buyer", "party", "customer", "client", "particulars", "name"] },
  invoice_date: { label: "Bill date", names: ["invoicedate", "billdate", "voucherdate", "vchdate", "invdate", "documentdate", "date"] },
  due_date: { label: "Due date", names: ["duedate", "dueon", "dueby", "paymentduedate"] },
  amount: { label: "Bill amount", names: ["invoiceamount", "invoicetotal", "billamount", "grosstotal", "grandtotal", "invoicevalue", "billvalue", "totalamount", "nettotal", "netamount", "openingamount", "amount", "total", "value"] },
  amount_pending: { label: "Amount still pending", names: ["pendingamount", "pendingbalance", "invoicebalance", "amountpending", "outstandingamount", "balanceamount", "balancedue", "amountdue", "dueamount", "closingbalance", "outstanding", "pending", "balance"] },
  amount_paid: { label: "Amount received", names: ["amountpaid", "paidamount", "amountreceived", "receivedamount", "received", "paid"] },
  paid_on: { label: "Date fully paid", names: ["paidon", "paiddate", "paymentdate", "receiptdate", "receivedon"] },
  buyer_phone: { label: "Buyer phone", names: ["buyerphone", "customerphone", "customermobile", "mobileno", "mobilenumber", "mobile", "phoneno", "phonenumber", "phone", "contactno", "contactnumber", "whatsappno", "whatsapp"] },
  buyer_city: { label: "City", names: ["buyercity", "city", "town", "station", "place"] },
  buyer_contact: { label: "Contact person", names: ["buyercontact", "contactperson", "contactname"] },
  buyer_code: { label: "Buyer code", names: ["buyercode", "customercode", "partycode", "ledgercode", "customerid"] },
  buyer_email: { label: "Email", names: ["buyeremail", "customeremail", "emailid", "email"] },
  buyer_gstin: { label: "GSTIN", names: ["buyergstin", "customergstin", "partygstin", "gstinuin", "gstin", "gstno", "gstnumber"] },
  buyer_language: { label: "Message language", names: ["buyerlanguage", "language"] },
  acceptance_date: { label: "Goods accepted on", names: ["acceptancedate", "deliverydate"] },
  agreed_due_date: { label: "Due date agreed in writing", names: ["agreedduedate"] },
  disputed: { label: "Disputed", names: ["disputed", "dispute"] },
} as const;

export type ImportField = keyof typeof FIELDS;
export const IMPORT_FIELDS = Object.keys(FIELDS) as ImportField[];
export const importFieldLabel = (f: ImportField): string => FIELDS[f].label;

/** Column position (0 = first) for each field that the file has. */
export type ImportMapping = Partial<Record<ImportField, number>>;

export interface ImportOptions {
  /** Used when a bill has no due date: due this many days after the bill date. */
  creditDays?: number | null;
  /** Message language for buyers seen for the first time. */
  language?: (typeof LANGUAGES)[number];
}

const HEADER_SEARCH_ROWS = 30;
/** A column heading as letters and digits only, without units in brackets. */
export const columnName = (s: string) => s.toLowerCase().replace(/\(.*?\)/g, " ").replace(/\b(in\s+)?(rs|inr)\b\.?\s*$/, "").replace(/[^a-z0-9]/g, "");

/** Guesses which column holds what; each column is used once. */
export function guessMapping(headers: string[]): ImportMapping {
  const names = headers.map(columnName);
  const candidates: Array<{ rank: number; field: ImportField; col: number }> = [];
  for (const field of IMPORT_FIELDS) {
    names.forEach((n, col) => {
      const rank = n ? (FIELDS[field].names as readonly string[]).indexOf(n) : -1;
      if (rank >= 0) candidates.push({ rank, field, col });
    });
  }
  candidates.sort((a, b) => a.rank - b.rank || a.col - b.col);
  const mapping: ImportMapping = {};
  const used = new Set<number>();
  for (const c of candidates) {
    if (mapping[c.field] !== undefined || used.has(c.col)) continue;
    mapping[c.field] = c.col;
    used.add(c.col);
  }
  return mapping;
}

/** Finds the line with the column names (exports put the business name and period above it). */
export function findHeader(rows: string[][]): { index: number; matched: number } {
  let best = { index: rows.findIndex((r) => r.some((c) => c.trim() !== "")), matched: 0 };
  rows.slice(0, HEADER_SEARCH_ROWS).forEach((r, index) => {
    const matched = Object.keys(guessMapping(r)).length;
    if (matched > best.matched && matched >= 2) best = { index, matched };
  });
  return best;
}

export function missingForImport(mapping: ImportMapping, options: ImportOptions): string[] {
  const missing = (["invoice_number", "buyer_name", "invoice_date"] as const).filter((f) => mapping[f] === undefined).map(importFieldLabel);
  if (mapping.amount === undefined && mapping.amount_pending === undefined) missing.push(FIELDS.amount.label);
  if (mapping.due_date === undefined && options.creditDays == null) missing.push("Due date (or the days of credit you give)");
  return missing;
}

type DateOrder = "dmy" | "mdy";
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function isoOf(y: number, m: number, d: number): string | null {
  const year = y < 100 ? 2000 + y : y;
  if (year < 2000 || year > 2100 || m < 1 || m > 12 || d < 1) return null;
  const t = new Date(Date.UTC(year, m - 1, d));
  return t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
}

/** 2026-04-01, 1/4/26, 01-04-2026, 1-Apr-26, 1 April 2026, or an Excel day number. Null when it is not a date. */
export function parseLooseDate(raw: string, order: DateOrder = "dmy"): string | null {
  const s = raw.trim().replace(/[T ]\d{1,2}:\d{2}.*$/, "");
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
  if (m) return isoOf(+m[1]!, +m[2]!, +m[3]!);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/.exec(s);
  if (m) return order === "dmy" ? isoOf(+m[3]!, +m[2]!, +m[1]!) : isoOf(+m[3]!, +m[1]!, +m[2]!);
  m = /^(\d{1,2})[-/. ]*([A-Za-z]{3,9})[-/., ]*(\d{4}|\d{2})$/.exec(s);
  if (m) return isoOf(+m[3]!, MONTHS.findIndex((x) => m![2]!.toLowerCase().startsWith(x)) + 1, +m[1]!);
  if (/^\d{5}(\.\d+)?$/.test(s)) return new Date(Date.UTC(1899, 11, 30) + Math.floor(+s) * 86_400_000).toISOString().slice(0, 10);
  return null;
}

/** Day first, as in India, unless the column can only be month first (a second part above 12, never a first). */
export function dateOrder(values: string[]): DateOrder {
  let dayFirst = false;
  let monthFirst = false;
  for (const v of values) {
    const m = /^(\d{1,2})[-/.](\d{1,2})[-/.](?:\d{4}|\d{2})\b/.exec(v.trim());
    if (m && +m[1]! > 12) dayFirst = true;
    if (m && +m[2]! > 12) monthFirst = true;
  }
  return monthFirst && !dayFirst ? "mdy" : "dmy";
}

/** "₹ 1,23,456.50 Dr" -> 123456.5; Cr and brackets are negative. Null when it is not an amount. */
export function parseLooseAmount(raw: string): number | null {
  let s = raw.trim().replace(/₹|\bINR\b|\bRs\.?/gi, "").trim();
  let sign = 1;
  if (/\bcr\.?$/i.test(s)) sign = -1;
  s = s.replace(/\s*\b[dc]r\.?$/i, "");
  if (/^\(.*\)$/.test(s)) { sign = -1; s = s.slice(1, -1); }
  s = s.replace(/[,\s]/g, "");
  if (!/^-?\d+(\.\d+)?$|^-?\.\d+$/.test(s)) return null;
  return Math.round(Number(s) * sign * 100) / 100;
}

/** Indian mobile or landline as +91 and 10 digits; null when it cannot be one. Takes the first of several. */
export function parseLoosePhone(raw: string): string | null {
  const first = raw.split(/[,/;]/)[0]!.replace(/\D/g, "").replace(/^0+/, "");
  const ten = first.length === 12 && first.startsWith("91") ? first.slice(2) : first;
  // A number already written as +91... is kept as it is (demo numbers start with 0 on purpose).
  const full = /^\+91(\d{10})$/.exec(raw.replace(/[\s-]/g, ""));
  return full ? `+91${full[1]}` : /^\d{10}$/.test(ten) ? `+91${ten}` : null;
}

/** Same buyer written slightly differently ("M/s. Om Textiles", "OM TEXTILES"). */
export const buyerNameKey = (name: string) =>
  name.toUpperCase().replace(/^\s*M\s*\/\s*S\b\.?/, "").replace(/[^\p{L}\p{N}\p{M}]/gu, "");

export type ImportRow = Omit<InvoiceRow, "buyer_code" | "buyer_phone" | "buyer_city" | "buyer_language"> & {
  rowNumber: number;
  buyer_code?: string;
  buyer_phone?: string;
  buyer_city?: string;
  /** Only when the file says it; otherwise the saved language, or `newBuyerLanguage`. */
  buyer_language?: InvoiceRow["buyer_language"];
  newBuyerLanguage?: InvoiceRow["buyer_language"];
  /** The file has only the pending amount, so `amount` is what is still owed, not the bill total. */
  pendingOnly?: boolean;
};

export interface ParsedTable {
  rows: ImportRow[];
  rejected: RejectedRow[];
  totalRows: number;
  /** Titles, totals and empty lines that are not bills. */
  ignored: number;
  /** Phone numbers that were not 10 digits, so left empty. */
  badPhones: number;
}

export const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Reads the rows under the header with the chosen columns. Row numbers are the file's own line numbers. */
export function parseTable(rows: string[][], headerIndex: number, mapping: ImportMapping, options: ImportOptions): ParsedTable {
  const headers = rows[headerIndex] ?? [];
  const body = rows.slice(headerIndex + 1);
  const names = headers.map(columnName);
  const statusCol = names.indexOf("invoicestatus");
  const currencyCol = names.findIndex(h => h === "currencycode" || h === "currency");
  const voucherCol = names.findIndex(h => h === "vouchertype" || h === "vchtype");
  const cell = (r: string[], f: ImportField) => (mapping[f] === undefined ? "" : (r[mapping[f]!] ?? "").trim());
  const DATE_FIELDS = ["invoice_date", "due_date", "paid_on", "acceptance_date", "agreed_due_date"] as const;
  const order = dateOrder(body.flatMap((r) => DATE_FIELDS.map((f) => cell(r, f))));

  const out: ParsedTable = { rows: [], rejected: [], totalRows: 0, ignored: 0, badPhones: 0 };
  const parsed: Array<{ row: ImportRow; raw: Record<string, string> }> = [];

  body.forEach((r, i) => {
    const number = cell(r, "invoice_number");
    const dateText = cell(r, "invoice_date");
    // Bills have a number or a date; totals, page headings and blank lines have neither.
    if (!number && !parseLooseDate(dateText, order)) { if (r.some((c) => c.trim())) out.ignored++; return; }
    out.totalRows++;
    const rowNumber = headerIndex + i + 2;
    const raw = Object.fromEntries(r.map((c, k) => [headers[k]?.trim() || `Column ${k + 1}`, c]));
    const problems: string[] = [];
    const status = columnName(r[statusCol] ?? "");
    const currency = (r[currencyCol] ?? "").trim().toUpperCase();
    const voucher = columnName(r[voucherCol] ?? "");
    if (currency && !["INR", "₹", "RS", "RS."].includes(currency)) problems.push("Only INR invoices can be imported");
    if (voucher && !["sales", "salesinvoice", "sale"].includes(voucher)) problems.push("Export sales invoices only");
    if (status && !["sent","overdue","partiallypaid","paid","unpaid","open","viewed","due"].includes(status))
      problems.push("Check the invoice status. Export issued invoices only");
    const bad = (f: ImportField, m: string) => { problems.push(`${FIELDS[f].label}: ${m}`); };
    const date = (f: (typeof DATE_FIELDS)[number]) => {
      const text = cell(r, f);
      if (!text) return undefined;
      const d = parseLooseDate(text, order);
      if (!d) bad(f, `"${text}" is not a date`);
      return d ?? undefined;
    };
    const money = (f: "amount" | "amount_pending" | "amount_paid") => {
      const text = cell(r, f);
      if (!text) return undefined;
      const n = parseLooseAmount(text);
      if (n === null) bad(f, `"${text}" is not an amount`);
      else if (!Number.isFinite(n) || Math.abs(n) >= 1e12) bad(f, "exceeds the supported amount");
      else if (n < 0) bad(f, "is a credit (minus) amount, so nothing to collect");
      return n ?? undefined;
    };

    const invoiceNumber = normaliseInvoiceNumber(number);
    if (!number) bad("invoice_number", "is empty");
    else if (!/^[A-Z0-9]{1,40}$/.test(invoiceNumber)) bad("invoice_number", `"${number}" has letters or signs we cannot use`);
    const name = cell(r, "buyer_name");
    if (!name || !buyerNameKey(name)) bad("buyer_name", "is empty");
    const invoiceDate = date("invoice_date");
    if (!dateText) bad("invoice_date", "is empty");
    const due = date("due_date") ?? (invoiceDate && !cell(r, "due_date") && options.creditDays != null ? addDays(invoiceDate, options.creditDays) : undefined);
    if (!due && !cell(r, "due_date")) bad("due_date", "is empty");
    if (invoiceDate && due && due < invoiceDate) bad("due_date", "is before the bill date");
    const paidOn = date("paid_on");
    const acceptance = date("acceptance_date");
    if (acceptance && invoiceDate && acceptance < invoiceDate) bad("acceptance_date", "is before the bill date");
    const agreed = date("agreed_due_date");

    const total = money("amount");
    const pending = money("amount_pending");
    const received = money("amount_paid");
    const pendingOnly = total === undefined && pending !== undefined;
    const amount = total ?? (pending !== undefined && received !== undefined ? Math.round((pending + received) * 100) / 100 : pending);
    let paid = received ?? (total !== undefined && pending !== undefined ? Math.round((total - pending) * 100) / 100 : 0);
    if (total === undefined && amount !== undefined && amount >= 1e12) bad("amount", "exceeds the supported amount");
    if (total !== undefined && pending !== undefined && received !== undefined &&
        Math.round(total * 100) !== Math.round(pending * 100) + Math.round(received * 100))
      bad("amount_pending", "does not match the bill total less payments");
    if (status === "paid" && !paidOn) bad("paid_on", "is needed for a paid invoice");
    if (status === "partiallypaid" && (paid <= 0 || paid >= (amount ?? 0) || pendingOnly && received === undefined))
      bad("amount_pending", "include the total and remaining balance for a partially paid invoice");
    if (problems.length === 0) {
      if (amount === undefined) bad(mapping.amount !== undefined ? "amount" : "amount_pending", "is empty");
      else if (amount === 0) bad(pendingOnly ? "amount_pending" : "amount", "is zero, so nothing to collect");
      else {
        if (paidOn && received === undefined && pending === undefined) paid = amount;
        if (paid < 0) bad("amount_pending", "is more than the bill amount");
        else if (paid > amount) bad("amount_paid", "is more than the bill amount");
        else if (paid === amount && !paidOn) bad("paid_on", "is empty, but the bill is fully paid");
        else if (paidOn && paid !== amount) bad("paid_on", "is only for fully paid bills");
        else if (paidOn && invoiceDate && paidOn < invoiceDate) bad("paid_on", "is before the bill date");
      }
    }
    if (problems.length) { out.rejected.push({ rowNumber, reason: problems.join("; "), raw }); return; }

    const phoneText = cell(r, "buyer_phone");
    const phone = phoneText ? parseLoosePhone(phoneText) : null;
    if (phoneText && !phone) out.badPhones++;
    const gstin = cell(r, "buyer_gstin").toUpperCase();
    const email = cell(r, "buyer_email");
    const langText = cell(r, "buyer_language").toLowerCase();
    const code = cell(r, "buyer_code").toUpperCase().replace(/[^A-Z0-9_-]+/g, "-").slice(0, 30);
    parsed.push({
      raw,
      row: {
        rowNumber,
        invoice_number: invoiceNumber,
        buyer_code: /[A-Z0-9]/.test(code) ? code : undefined,
        buyer_name: name.slice(0, 200),
        buyer_gstin: GSTIN.test(gstin) ? gstin : undefined,
        buyer_contact: cell(r, "buyer_contact") || undefined,
        buyer_phone: phone ?? undefined,
        buyer_email: EMAIL.test(email) ? email : undefined,
        buyer_language: LANGUAGES.find((l) => l === langText),
        newBuyerLanguage: options.language,
        buyer_city: cell(r, "buyer_city") || undefined,
        invoice_date: invoiceDate!,
        acceptance_date: acceptance ?? invoiceDate!,
        agreed_due_date: agreed,
        due_date: due!,
        amount: amount!,
        amount_paid: paid,
        paid_on: paidOn,
        disputed: /^(y|yes|true|1)$/i.test(cell(r, "disputed")),
        ...(pendingOnly && received === undefined ? { pendingOnly: true } : {}),
      },
    });
  });

  // The same number again: an exact repeat is dropped; different values usually mean one line per item,
  // and picking one of them would import a wrong amount, so none is taken.
  const byNumber = new Map<string, typeof parsed>();
  for (const p of parsed) byNumber.set(p.row.invoice_number, [...(byNumber.get(p.row.invoice_number) ?? []), p]);
  for (const list of byNumber.values()) {
    const first = list[0]!;
    const same = list.every((p) => p.row.amount === first.row.amount && p.row.amount_paid === first.row.amount_paid &&
      p.row.invoice_date === first.row.invoice_date && p.row.due_date === first.row.due_date &&
      p.row.paid_on === first.row.paid_on && p.row.buyer_code === first.row.buyer_code &&
      buyerNameKey(p.row.buyer_name) === buyerNameKey(first.row.buyer_name));
    list.forEach((p, k) => {
      if (same && k === 0) out.rows.push(p.row);
      else out.rejected.push({
        rowNumber: p.row.rowNumber,
        reason: same
          ? `Bill number: repeats row ${first.row.rowNumber}`
          : `Bill number: ${p.row.invoice_number} is on ${list.length} rows with different details; export one row per bill`,
        raw: p.raw,
      });
    });
  }
  out.rejected.sort((a, b) => a.rowNumber - b.rowNumber);
  return out;
}
