/**
 * M61: bills as Tally and Zoho Books send them, turned into the same table a file upload gives, so every check on an
 * upload also applies here. Nothing in this file contacts anyone.
 */
import { normaliseInvoiceNumber } from "./common";
import { parseLooseAmount, parseTable, type ImportField, type ImportOptions, type ParsedTable } from "./tableImport";

export interface BookBill {
  /** The bill's own id in the books. Tally's report has none, so there it is the party and the number. */
  id: string;
  number: string;
  buyer: string;
  date: string;
  due: string;
  /** Absent: the books only gave what is still owed. */
  total?: string;
  pending: string;
  paidOn?: string;
  status?: string;
  currency?: string;
  /** Why this bill cannot be taken as it is. */
  refuse?: string;
}

/** Bills in Zoho Books that nobody owes money on yet, or any more. */
const NOT_ISSUED = new Set(["draft", "void", "pending_approval", "approved", "rejected"]);

export function zohoBills(invoices: Array<Record<string, unknown>>): BookBill[] {
  const s = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
  const bills = new Map<string, BookBill>();
  const people = new Map<string, Set<string>>();
  for (const i of invoices) {
    if (NOT_ISSUED.has(s(i.status))) continue;
    const buyer = s(i.customer_name);
    people.set(buyer, (people.get(buyer) ?? new Set()).add(s(i.customer_id)));
    bills.set(s(i.invoice_id), {
      id: s(i.invoice_id), number: s(i.invoice_number), buyer, date: s(i.date), due: s(i.due_date), total: s(i.total), pending: s(i.balance),
      status: s(i.status), currency: s(i.currency_code), ...(s(i.status) === "paid" ? { paidOn: s(i.last_payment_date) } : {}),
      ...(Number(i.write_off_amount) > 0 ? { refuse: "Part of this bill was written off in your books. Update it here yourself" } : {}),
    });
  }
  for (const b of bills.values()) if (people.get(b.buyer)!.size > 1) b.refuse = "Two customers in your books have this name. Give them different names there";
  return [...bills.values()];
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
/** Tally also writes control characters as &#4;, which no XML reader accepts. They mean nothing here. */
const text = (s: string) => s
  .replace(/&(?:#(\d{1,6})|#x([0-9a-f]{1,5})|(amp|lt|gt|quot|apos));/gi, (_, d, h, n) =>
    n ? ENTITIES[n.toLowerCase()]! : String.fromCodePoint(Math.min(d ? Number(d) : parseInt(h, 16), 0x10ffff)))
  .replace(/\p{Cc}/gu, " ").trim();

/**
 * Tally's Bills Receivable report. Each bill is a BILLFIXED block (date, number, party) followed by its amounts as
 * separate tags. Money owed to the business has a minus sign; money without one is an advance or a credit.
 * Null when this is not that report. No pattern reads past the next "<", so a broken file cannot make this slow.
 */
export function tallyBills(xml: string): BookBill[] | null {
  const parts = xml.split(/<BILLFIXED\b[^<>]*>/i).slice(1);
  if (!parts.length) return null;
  return parts.map((part) => {
    const tag = (name: string) => text(new RegExp(`<${name}\\b[^<>]*>([^<]*)</${name}>`, "i").exec(part)?.[1] ?? "");
    // Minus becomes plain, and plain becomes a credit, which the checks leave out with a reason.
    const owed = (raw: string) => { const n = raw ? parseLooseAmount(raw) : null; return n === null ? raw : n <= 0 ? String(Math.abs(n)) : `-${n}`; };
    const total = owed(tag("BILLOP"));
    const number = tag("BILLREF"), buyer = tag("BILLPARTY");
    return { id: `${buyer}|${number}`.slice(0, 300), number, buyer, date: tag("BILLDATE"), due: tag("BILLDUE"), ...(total ? { total } : {}), pending: owed(tag("BILLCL")) };
  });
}

/** The request that asks Tally for that report from one named company, so another open company is never read. */
export function tallyRequest(company: string): string {
  const name = company.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
  return "<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Data</TYPE><ID>Bills Receivable</ID></HEADER><BODY><DESC><STATICVARIABLES>" +
    `<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>${name}</SVCURRENTCOMPANY></STATICVARIABLES></DESC></BODY></ENVELOPE>`;
}

const COLUMNS = ["Invoice Number", "Customer Name", "Invoice Date", "Due Date", "Total", "Balance", "Paid Date", "Invoice Status", "Currency Code"];
const FIELDS: ImportField[] = ["invoice_number", "buyer_name", "invoice_date", "due_date", "amount", "amount_pending", "paid_on"];
const MAPPING = Object.fromEntries(FIELDS.map((f, i) => [f, i]));

/** The same checks as an uploaded file. Row 2 is the first bill, as in a file with one line of headings. */
export function parseBooks(bills: BookBill[], options: ImportOptions): ParsedTable {
  const rows = bills.map((b) => [b.number, b.buyer, b.date, b.due, b.total ?? "", b.pending, b.paidOn ?? "", b.status ?? "", b.currency ?? ""]);
  const parsed = parseTable([COLUMNS, ...rows], 0, MAPPING, options);
  const refused = new Map(bills.flatMap((b, i) => (b.refuse ? [[i + 2, b.refuse] as const] : [])));
  if (!refused.size) return parsed;
  const out = parsed.rows.filter((r) => refused.has(r.rowNumber));
  return {
    ...parsed, rows: parsed.rows.filter((r) => !refused.has(r.rowNumber)),
    rejected: [...parsed.rejected, ...out.map((r) => ({ rowNumber: r.rowNumber, reason: refused.get(r.rowNumber)!, raw: { invoice_number: r.invoice_number, buyer_name: r.buyer_name } }))]
      .sort((a, b) => a.rowNumber - b.rowNumber),
  };
}

export const bookNumber = (b: BookBill) => normaliseInvoiceNumber(b.number);

/** A bill saved here, in paise. */
export interface SavedBill {
  buyerCode: string; date: string; due: string; amount: number; paid: number; status: string;
  /** Received through Rinmukti: online, cash or bank. Not what earlier books said. */
  recorded: number;
}
export interface BookRow { buyer_code: string; invoice_date: string; due_date: string; amount: number; amount_paid: number; paid_on?: string; pendingOnly?: boolean }

/**
 * new / update: safe to take. same: nothing to do, or the books are behind.
 * The rest wait for a person: details (total or dates differ), received (money recorded in both places),
 * paid-here (settled here, open in the books), buyer (another buyer's bill has this number).
 */
export type BookVerdict = "new" | "update" | "same" | "details" | "received" | "paid-here" | "buyer";

export function compareBill(s: SavedBill | undefined, r: BookRow): BookVerdict {
  if (!s) return "new";
  if (s.buyerCode !== r.buyer_code) return "buyer";
  if (s.status === "written_off") return "same";
  const total = Math.round(r.amount * 100);
  if (s.status === "paid") return r.paid_on ? "same" : "paid-here";
  if (s.date !== r.invoice_date || s.due !== r.due_date || (r.pendingOnly ? total > s.amount : total !== s.amount)) return "details";
  const paid = r.pendingOnly ? s.amount - total : Math.round(r.amount_paid * 100);
  if (paid <= s.paid && !r.paid_on) return "same";
  // Part paid in both places: the books may or may not include what was received here.
  return s.recorded > 0 && !r.paid_on ? "received" : "update";
}
