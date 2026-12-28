import { addDays } from "@rinmukti/core";
import { generateInvoices, type InvoiceCsvRow } from "./invoices";

/** many = a few bills a year from each of many small buyers. few = twenty buyers who order all the time. */
export type Shape = "many" | "few";
const FEW = 20;
const HALF_YEARS = 10;

/**
 * M69: about four and a half years of one made-up business with this many bills, oldest first. Every half year is a run of the ordinary
 * generator, so habits, part payments and disputes are the same as elsewhere. Older bills are all settled, and only the
 * last months are still open, as in real books.
 */
export function largeRegister(bills: number, shape: Shape, asOf: string, seed = 42): InvoiceCsvRow[] {
  // A buyer settles five or six bills in half a year. Make a few too many, then drop the oldest.
  const buyers = Math.ceil(bills / HALF_YEARS / 5);
  const rows: InvoiceCsvRow[] = [];
  const first = new Map<string, InvoiceCsvRow>();
  for (let half = 0; half < HALF_YEARS; half++) {
    for (const row of generateInvoices(buyers, seed + half, addDays(asOf, -182 * half)).rows) {
      if (half > 0 && !row.paid_on) continue;
      const code = shape === "few" ? `B${(Number(row.buyer_code.slice(1)) % FEW) + 1}` : row.buyer_code;
      // The generator draws a name, phone and city per run: a buyer keeps the first ones.
      const buyer = first.get(code) ?? row;
      first.set(code, buyer);
      rows.push({
        ...row, invoice_number: `H${half}-${row.invoice_number}`, buyer_code: code, buyer_name: buyer.buyer_name, buyer_contact: buyer.buyer_contact,
        buyer_phone: buyer.buyer_phone, buyer_email: buyer.buyer_email, buyer_language: buyer.buyer_language, buyer_city: buyer.buyer_city,
      });
    }
  }
  if (rows.length < bills) throw new Error(`Only ${rows.length} bills generated`);
  return rows.sort((a, b) => a.invoice_date.localeCompare(b.invoice_date) || a.invoice_number.localeCompare(b.invoice_number)).slice(-bills);
}

/** What the books add up to, worked out from the rows alone, to compare with what the app shows. */
export function bookTotals(rows: InvoiceCsvRow[], asOf: string) {
  const open = rows.filter((r) => !r.paid_on);
  const owed = (list: InvoiceCsvRow[]) => Math.round(list.reduce((sum, r) => sum + Number(r.amount) - Number(r.amount_paid || 0), 0) * 100) / 100;
  return { bills: rows.length, buyers: new Set(rows.map((r) => r.buyer_code)).size, open: open.length, outstanding: owed(open), overdue: owed(open.filter((r) => r.due_date < asOf)) };
}
