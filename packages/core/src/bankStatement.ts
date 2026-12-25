/**
 * M58: reads the bank statement an owner downloads, and suggests which bill each deposit paid. Suggestions only:
 * nothing here records money, and anything that could be read two ways is left for a person to decide.
 */
import { normaliseInvoiceNumber } from "./common";
import { columnName, dateOrder, parseLooseAmount, parseLooseDate } from "./tableImport";

const COLUMNS = {
  date: ["transactiondate", "txndate", "trandate", "date", "postdate", "postingdate", "bookingdate", "valuedate", "valuedt"],
  details: ["narration", "transactionremarks", "description", "particulars", "transactiondetails", "transactionparticulars", "details", "remarks"],
  reference: ["utr", "utrno", "utrnumber", "chqrefno", "chqrefnumber", "refnochequeno", "chequerefno", "refno", "referenceno", "referencenumber", "transactionid", "tranid", "chequenumber", "chequeno", "chqno"],
  credit: ["depositamount", "depositamt", "deposits", "deposit", "creditamount", "creditamt", "credit", "credits", "cr"],
  amount: ["transactionamount", "amount"],
  type: ["drcr", "crdr", "debitcredit", "creditdebit", "transactiontype", "type"],
} as const;
type Column = keyof typeof COLUMNS;

export interface BankLine {
  /** The file's own line number. */
  rowNumber: number;
  date: string;
  paise: number;
  details: string;
  /** Letters and digits only. Null when the bank gave none worth comparing. */
  reference: string | null;
  /** Tells equal lines of one file apart: 0 for the first. */
  repeat: number;
}

export interface BankStatement {
  lines: BankLine[];
  problems: Array<{ rowNumber: number; reason: string }>;
  /** Withdrawals, which are not money from buyers. */
  withdrawals: number;
}

function columnsOf(row: string[]): Partial<Record<Column, number>> {
  const names = row.map(columnName);
  const found: Partial<Record<Column, number>> = {};
  for (const c of Object.keys(COLUMNS) as Column[]) {
    const name = COLUMNS[c].find((n) => names.includes(n));
    if (name) found[c] = names.indexOf(name);
  }
  return found;
}

/** A reference worth comparing: not the row of zeros or dashes a bank prints when it has none. */
export function bankReference(raw: string): string | null {
  const s = raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 60);
  return s.length >= 4 && /[1-9]/.test(s) ? s : null;
}

/** Null when these rows are not a bank statement we can read. */
export function parseBankStatement(rows: string[][], today: string): BankStatement | null {
  let at = -1;
  let col: Partial<Record<Column, number>> = {};
  for (const [i, r] of rows.slice(0, 40).entries()) {
    const c = columnsOf(r);
    if (c.date !== undefined && c.details !== undefined && (c.credit !== undefined || c.amount !== undefined)) { at = i; col = c; break; }
  }
  if (at < 0) return null;
  const body = rows.slice(at + 1);
  const cell = (r: string[], c: Column) => (col[c] === undefined ? "" : (r[col[c]!] ?? "").trim());
  const order = dateOrder(body.map((r) => cell(r, "date")));
  const out: BankStatement = { lines: [], problems: [], withdrawals: 0 };
  const seen = new Map<string, number>();

  body.forEach((r, i) => {
    const rowNumber = at + i + 2;
    const date = parseLooseDate(cell(r, "date"), order);
    if (!date) return; // opening balance, totals, page headings
    const bad = (reason: string) => { out.problems.push({ rowNumber, reason }); };

    let text: string;
    if (col.credit !== undefined) {
      text = cell(r, "credit").replace(/\s*\bcr\.?$/i, "");
      if (!text || /^-+$/.test(text) || parseLooseAmount(text) === 0) { out.withdrawals++; return; }
    } else {
      const raw = cell(r, "amount");
      const side = /^(c|d)(r|redit|ebit)?\.?$/i.exec(cell(r, "type"))?.[1] ?? /\b([cd])r\.?$/i.exec(raw)?.[1];
      if (side?.toUpperCase() === "D") { out.withdrawals++; return; }
      if (!side) return bad("The file does not say whether this is a deposit or a withdrawal.");
      text = raw.replace(/\s*\bcr\.?$/i, "");
    }
    const amount = parseLooseAmount(text);
    if (amount === null || amount >= 1e12) return bad(`"${text.slice(0, 40)}" is not an amount.`);
    if (amount <= 0) return bad("A minus deposit: the bank took money back. Undo the payment it belongs to.");
    if (date > today) return bad("The date is in the future.");

    const details = cell(r, "details").replace(/\s+/g, " ").slice(0, 300);
    const reference = bankReference(cell(r, "reference"));
    const paise = Math.round(amount * 100);
    const same = JSON.stringify([date, paise, reference, details]);
    const repeat = seen.get(same) ?? 0;
    seen.set(same, repeat + 1);
    out.lines.push({ rowNumber, date, paise, details, reference, repeat });
  });
  return out;
}

export interface MatchBill {
  id: number;
  number: string;
  buyerCode: string;
  buyerName: string;
  /** 0 when the bill is settled. */
  owedPaise: number;
  invoiceDate: string;
  dueDate: string;
  /** Received according to the books, with no date or payment behind it. */
  undatedPaise: number;
}

export interface KnownPayment {
  buyerCode: string;
  paise: number;
  paidOn: string;
  source: string;
  reference: string | null;
}

export interface Allocation { invoiceId: number; paise: number }

export interface Suggestion {
  /** sure: ready to confirm. check: a person has to look first. */
  level: "sure" | "check";
  reason: string;
  allocations: Allocation[];
}

const esc = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, "\\$&");
const COMPANY_WORDS = /\b(M\s*\/\s*S|MESSRS|PVT|PRIVATE|LTD|LIMITED|LLP|CO|COMPANY|AND|THE)\b/g;
const words = (s: string) => ` ${s.toUpperCase().replace(COMPANY_WORDS, " ").replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").trim()} `;
const squash = (s: string) => s.toUpperCase().replace(/[^\p{L}\p{N}\p{M}]/gu, "");
/** Payouts from a gateway hold many online payments, each of which was already recorded when the buyer paid. */
const GATEWAY = /\b(RAZORPAY|PAYU|CASHFREE|CCAVENUE|BILLDESK|INSTAMOJO|STRIPE|PAYTM\s*PAYMENTS?)\b/i;
/** A payment of the same amount this close by may be the same money. */
const SAME_DAYS = 5;
const near = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) <= SAME_DAYS * 86_400_000;

/** Whether the bank's description quotes this bill number, however it is spaced or punctuated. */
function quotes(details: string, squashed: string, number: string): boolean {
  const n = normaliseInvoiceNumber(number);
  if (!n || !squashed.includes(n)) return false;
  // "123" or "A1" alone could be anything, so short and all-digit numbers need the word before them.
  const weak = n.length < 3 || /^\d+$/.test(n);
  const prefix = "(?:INVOICE|INV|BILLS?|NO)[^A-Z0-9]*";
  const gap = n.length >= 5 && !weak ? "[ \\-_/.]*" : "[\\-_/.]*";
  return new RegExp(`(?<![A-Z0-9])(?:${prefix})${weak ? "+" : "*"}${[...n].map(esc).join(gap)}(?![A-Z0-9])`).test(details.toUpperCase());
}

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0 })}`;

/** The bills one payment settles, oldest due first. */
export function oldestFirst(bills: MatchBill[], paise: number): Allocation[] {
  const out: Allocation[] = [];
  let left = paise;
  for (const b of [...bills].sort((x, y) => x.dueDate.localeCompare(y.dueDate) || x.id - y.id)) {
    const part = Math.min(left, b.owedPaise);
    if (part > 0) out.push({ invoiceId: b.id, paise: part });
    left -= part;
  }
  return out;
}

/**
 * Suggests a bill for each deposit, in order: a bill already covered by an earlier line of the same file has that
 * much less to pay. `buyers` must hold every buyer, so a name that fits two of them is seen as unclear.
 */
export function matchDeposits(lines: BankLine[], bills: MatchBill[], known: KnownPayment[]): Suggestion[] {
  const owed = new Map(bills.map((b) => [b.id, b.owedPaise]));
  const now = (b: MatchBill): MatchBill => ({ ...b, owedPaise: owed.get(b.id)! });
  const names = new Map<string, { spaced: string; joined: string }>();
  for (const b of bills) if (!names.has(b.buyerCode)) names.set(b.buyerCode, { spaced: words(b.buyerName), joined: squash(words(b.buyerName)) });

  return lines.map((line) => {
    const s = suggest(line);
    for (const a of s.allocations) owed.set(a.invoiceId, owed.get(a.invoiceId)! - a.paise);
    return s;
  });

  function suggest(line: BankLine): Suggestion {
    const check = (reason: string, allocations: Allocation[] = []): Suggestion => ({ level: "check", reason, allocations });
    if (GATEWAY.test(line.details)) return check("This looks like a payout from an online payment company. Online payments are already recorded when the buyer pays.");

    const squashed = squash(line.details);
    const spaced = words(line.details);
    const quoted = bills.filter((b) => quotes(line.details, squashed, b.number));
    let who = [...names].filter(([, n]) => (n.joined.length >= 4 && spaced.includes(n.spaced)) || (n.joined.length >= 8 && squashed.includes(n.joined)));
    // "Om Textiles" also sits inside "Shri Om Textiles": the longer name is the one written.
    who = who.filter(([code, n]) => !who.some(([other, m]) => other !== code && m.joined.length > n.joined.length && m.joined.includes(n.joined)));
    const named = who.map(([code]) => code);

    const open = quoted.map(now).filter((b) => b.owedPaise > 0);
    if (quoted.length && !open.length) return check(`Bill ${quoted[0]!.number} is already settled. This may be the same money, or an extra payment.`);
    if (new Set(open.map((b) => b.buyerCode)).size > 1) return check("The description mentions bills of different buyers.");
    if (open.length && named.length && !named.includes(open[0]!.buyerCode)) {
      return check(`The bill number belongs to ${open[0]!.buyerName}, but the description names someone else.`);
    }

    let pick: Suggestion;
    const total = open.reduce((n, b) => n + b.owedPaise, 0);
    if (open.length === 1) {
      const b = open[0]!;
      pick = line.paise <= b.owedPaise
        ? { level: "sure", reason: `The description has bill number ${b.number}.`, allocations: [{ invoiceId: b.id, paise: line.paise }] }
        : check(`${rupees(line.paise - b.owedPaise)} more than bill ${b.number} still owes.`, oldestFirst(open, line.paise));
    } else if (open.length) {
      pick = check(line.paise === total ? `One payment for ${open.length} bills.` : `The description has ${open.length} bills, which add up to ${rupees(total)}.`, oldestFirst(open, line.paise));
    } else if (named.length > 1) {
      return check("The name fits more than one of your buyers.");
    } else if (named.length === 1) {
      const theirs = bills.filter((b) => b.buyerCode === named[0]).map(now).filter((b) => b.owedPaise > 0);
      const name = bills.find((b) => b.buyerCode === named[0])!.buyerName;
      if (!theirs.length) return check(`${name} has no unpaid bill.`);
      const exact = theirs.filter((b) => b.owedPaise === line.paise);
      const all = theirs.reduce((n, b) => n + b.owedPaise, 0);
      if (exact.length === 1) pick = { level: "sure", reason: `${name} owes exactly this on bill ${exact[0]!.number}.`, allocations: [{ invoiceId: exact[0]!.id, paise: line.paise }] };
      else if (exact.length) pick = check(`${name} has ${exact.length} bills of this amount.`, oldestFirst(exact, line.paise));
      else if (all < line.paise) pick = check(`${rupees(line.paise - all)} more than ${name} owes.`, oldestFirst(theirs, line.paise));
      else if (all === line.paise) pick = check(`This is all ${name} owes, on ${theirs.length} bills.`, oldestFirst(theirs, line.paise));
      else {
        const parts = oldestFirst(theirs, line.paise);
        const whole = parts.every((a) => theirs.find((b) => b.id === a.invoiceId)!.owedPaise === a.paise);
        pick = check(whole ? `This is exactly the ${parts.length} oldest bills of ${name} together.` : `${name} has no bill of exactly this amount. The oldest is filled in.`, parts);
      }
    } else {
      const exact = bills.map(now).filter((b) => b.owedPaise === line.paise);
      if (exact.length !== 1) return check(exact.length ? `${exact.length} bills are for this amount, and the description names no buyer.` : "No bill, buyer or amount matches.");
      pick = check(`Only the amount matches, on ${exact[0]!.buyerName}’s bill ${exact[0]!.number}.`, [{ invoiceId: exact[0]!.id, paise: line.paise }]);
    }

    // Anything that suggests the same money is already counted beats a good match.
    const first = bills.find((b) => b.id === pick.allocations[0]!.invoiceId)!;
    const twin = known.find((k) => k.buyerCode === first.buyerCode && k.paise === line.paise && near(k.paidOn, line.date));
    const reused = line.reference && known.find((k) => k.reference === line.reference);
    if (reused) return check("A payment with this reference number is already recorded.", pick.allocations);
    if (twin) return check(`${first.buyerName} already has a payment of ${rupees(line.paise)} around this date. This may be the same money.`, pick.allocations);
    const undated = pick.allocations.map((a) => bills.find((b) => b.id === a.invoiceId)!).find((b) => b.undatedPaise > 0);
    if (undated) return check(`Your books already show ${rupees(undated.undatedPaise)} received on bill ${undated.number}, without a date. This may be the same money.`, pick.allocations);
    if (pick.level === "sure" && line.date < first.invoiceDate) return check(`This arrived before bill ${first.number} was made.`, pick.allocations);
    return pick;
  }
}
