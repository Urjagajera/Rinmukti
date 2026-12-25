/**
 * M60: one buyer's statement for a period. The screen, the buyer's PDF and the accountant's CSV all use this result.
 *   opening balance + bills - payments = closing balance
 *   closing balance = still owed on bills - money received that is not used on those bills
 * Dates are India dates and money is whole paise, so nothing is rounded.
 */
export interface StatementBill {
  id: number;
  number: string;
  on: string;
  dueOn: string;
  paise: number;
  /** Received according to the books, with no date recorded. */
  undatedPaise: number;
  disputed: boolean;
  /** A promise that was open at the end of the period. */
  promisedOn: string | null;
  /** Our estimate, for the business only. Null when it cannot be given for this date. */
  expectedOn: string | null;
}
export type PaidHow = "online" | "simulated" | "cash" | "bank" | "books" | "undated";
/** One receipt's share of one bill, or the part of it not used on any bill (billId null). */
export interface StatementMoney {
  /** The same for all shares of one receipt. */
  receipt: string;
  on: string;
  how: PaidHow;
  reference: string | null;
  billId: number | null;
  paise: number;
}
export interface StatementEntry {
  on: string;
  kind: "bill" | "payment";
  /** The bill, or the bills this payment was used on. */
  bills: Array<{ id: number; number: string; paise: number }>;
  dueOn: string | null;
  how: PaidHow | null;
  reference: string | null;
  billedPaise: number;
  receivedPaise: number;
  unusedPaise: number;
  balancePaise: number;
}
export interface UnpaidBill { id: number; number: string; dueOn: string; owedPaise: number; overdue: boolean; disputed: boolean; promisedOn: string | null; expectedOn: string | null }
export interface Statement {
  from: string;
  to: string;
  openingPaise: number;
  billedPaise: number;
  receivedPaise: number;
  closingPaise: number;
  entries: StatementEntry[];
  unpaid: UnpaidBill[];
  owedPaise: number;
  overduePaise: number;
  promisedPaise: number;
  /** Received, but not used on a bill dated up to the end of the period. */
  advancePaise: number;
  /** Included money whose real date is not known; it is shown on the bill's date. */
  undatedPaise: number;
}

export function buildStatement(bills: StatementBill[], money: StatementMoney[], from: string, to: string): Statement {
  const byId = new Map(bills.map((b) => [b.id, b]));
  const dated = bills.filter((b) => b.on <= to);
  const owed = new Map(dated.map((b) => [b.id, b.paise]));
  const undated = dated.filter((b) => b.undatedPaise > 0)
    .map((b): StatementMoney => ({ receipt: `undated:${b.id}`, on: b.on, how: "undated", reference: null, billId: b.id, paise: b.undatedPaise }));

  const receipts = new Map<string, StatementEntry>();
  let advancePaise = 0;
  for (const m of [...undated, ...money]) {
    if (m.on > to) continue;
    const e = receipts.get(m.receipt) ?? {
      on: m.on, kind: "payment", bills: [], dueOn: null, how: m.how, reference: m.reference, billedPaise: 0, receivedPaise: 0, unusedPaise: 0, balancePaise: 0,
    };
    receipts.set(m.receipt, e);
    e.receivedPaise += m.paise;
    if (m.billId === null) e.unusedPaise += m.paise;
    else e.bills.push({ id: m.billId, number: byId.get(m.billId)!.number, paise: m.paise });
    if (m.billId !== null && owed.has(m.billId)) owed.set(m.billId, owed.get(m.billId)! - m.paise);
    else advancePaise += m.paise;
  }

  const all: StatementEntry[] = [
    ...dated.map((b): StatementEntry => ({
      on: b.on, kind: "bill", bills: [{ id: b.id, number: b.number, paise: b.paise }], dueOn: b.dueOn, how: null, reference: null,
      billedPaise: b.paise, receivedPaise: 0, unusedPaise: 0, balancePaise: 0,
    })),
    ...receipts.values(),
  ].sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0)); // stable: on one day, bills come before payments

  let balance = 0;
  for (const e of all) e.balancePaise = balance += e.billedPaise - e.receivedPaise;
  const entries = all.filter((e) => e.on >= from);
  const sum = (xs: number[]) => xs.reduce((n, x) => n + x, 0);
  const billedPaise = sum(entries.map((e) => e.billedPaise));
  const receivedPaise = sum(entries.map((e) => e.receivedPaise));
  const unpaid = dated.filter((b) => owed.get(b.id)! > 0).map((b): UnpaidBill => ({
    id: b.id, number: b.number, dueOn: b.dueOn, owedPaise: owed.get(b.id)!, overdue: b.dueOn < to, disputed: b.disputed, promisedOn: b.promisedOn, expectedOn: b.expectedOn,
  })).sort((a, b) => (a.dueOn < b.dueOn ? -1 : a.dueOn > b.dueOn ? 1 : a.id - b.id));
  return {
    from, to, openingPaise: balance - billedPaise + receivedPaise, billedPaise, receivedPaise, closingPaise: balance, entries, unpaid,
    owedPaise: sum(unpaid.map((b) => b.owedPaise)),
    overduePaise: sum(unpaid.filter((b) => b.overdue).map((b) => b.owedPaise)),
    promisedPaise: sum(unpaid.filter((b) => b.promisedOn).map((b) => b.owedPaise)),
    advancePaise,
    undatedPaise: sum(undated.map((m) => m.paise)),
  };
}
