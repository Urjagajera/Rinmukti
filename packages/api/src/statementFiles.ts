/** M60: the buyer's PDF and the accountant's CSV. Both only print what getStatements worked out. */
import Papa from "papaparse";
import { describeHistory, historyActor, type PaidHow, type StatementEntry } from "@rinmukti/core";
import type { BuyerStatement, HistoryRow, Statements } from "@rinmukti/db";
import { day, INK, money, RIGHT, startPdf } from "./pdf";

const HOW: Record<PaidHow, string> = {
  online: "Paid online", simulated: "Simulated online payment, no real money", cash: "Cash", bank: "Bank transfer or cheque",
  books: "Payment in the seller's books", undated: "Received earlier, date not recorded",
};
const BILLS_ON_A_LINE = 8;

/** Goes to the buyer, so it has no estimates, scores, notes, undone payments or left-out bills. */
export async function statementPdf(all: Statements, s: BuyerStatement): Promise<Buffer> {
  const { doc, line, heading, figure, table, finish } = startPdf(`Statement of account${all.demo ? " - demo data" : ""}`);
  if (all.demo) line("DEMO DATA. This business and these amounts are made up. This is not a real statement.", { strong: true, color: INK.red });
  line("Statement of account", { strong: true, size: 18 });
  line(`From: ${[all.seller.name, all.seller.city, all.seller.gstin && `GSTIN ${all.seller.gstin}`].filter(Boolean).join("   ·   ")}`);
  line(`To: ${[s.buyer.name, s.buyer.city, s.buyer.gstin && `GSTIN ${s.buyer.gstin}`].filter(Boolean).join("   ·   ")}`);
  line(`Period: ${day(s.from)} to ${day(s.to)}`);
  if (s.closingPaise < 0) figure("Paid ahead", money(-s.closingPaise), `More received than billed on ${day(s.to)}.`);
  else figure(`Balance on ${day(s.to)}`, money(s.closingPaise), s.overduePaise ? `${money(s.overduePaise)} is past its due date.` : "Nothing is past its due date.", s.overduePaise > 0);
  // What to pay comes first. The bills and payments behind it follow.
  heading(s.unpaid.length ? `Bills not fully paid on ${day(s.to)}` : `No unpaid bills on ${day(s.to)}`);
  if (s.unpaid.length) table(["Due", "Bill", "Still owed"], [RIGHT], [
    ...s.unpaid.map((b) => ({
      first: day(b.dueOn), text: [b.number, b.overdue && "overdue", b.disputed && "on hold, problem reported", b.promisedOn && `promised by ${day(b.promisedOn)}`].filter(Boolean).join("  ·  "), cells: [money(b.owedPaise)],
    })),
    { first: "", text: `Total${s.overduePaise ? `, of which ${money(s.overduePaise)} is overdue` : ""}`, cells: [money(s.owedPaise)], strong: true },
  ]);
  heading("Bills and payments");
  table(["Date", "Details", "Billed", "Received", "Balance"], [380, 462, RIGHT], [
    { first: day(s.from), text: "Opening balance", cells: ["", "", money(s.openingPaise)], strong: true },
    ...s.entries.map((e) => ({
      first: day(e.on), text: describe(e), cells: [e.billedPaise ? money(e.billedPaise) : "", e.receivedPaise ? money(e.receivedPaise) : "", money(e.balancePaise)],
    })),
    { first: day(s.to), text: "Closing balance", cells: [money(s.billedPaise), money(s.receivedPaise), money(s.closingPaise)], strong: true },
  ]);
  if (!s.entries.length) line("No bills or payments in this period.");

  if (s.advancePaise) line(`Received but not yet used on these bills: ${money(s.advancePaise)}. It is already taken off the closing balance.`);
  doc.moveDown(0.8);
  line(`Prepared on ${day(all.today)} from the records of ${all.seller.name}. Please tell them if anything is missing or wrong.`, { size: 9, color: INK.soft });
  return finish(`Statement of account${all.demo ? " · DEMO DATA" : ""}`, `${s.buyer.name.replace(/[^\x20-\x7e]/g, "").trim() || s.buyer.code}`);
}

function describe(e: StatementEntry) {
  if (e.kind === "bill") return `Bill ${e.bills[0]!.number}, due ${day(e.dueOn!)}`;
  const shown = e.bills.slice(0, BILLS_ON_A_LINE).map((b) => b.number).join(", ") + (e.bills.length > BILLS_ON_A_LINE ? ` and ${e.bills.length - BILLS_ON_A_LINE} more` : "");
  return [HOW[e.how!], e.reference && `ref. ${e.reference}`, shown && `for ${shown}`, e.unusedPaise && `${money(e.unusedPaise)} not used on a bill`].filter(Boolean).join(", ");
}

/** A cell that a spreadsheet would run as a formula gets a quote mark in front. Also after spaces or a new line. */
export const FORMULA = /^\s*[=+\-@\t\r]/;

export function statementsCsv(all: Statements): string {
  // Numbers stay numbers, so that they can be added up.
  const rows = all.statements.flatMap((s) => {
    const row = (on: string, type: string, c: { bills?: string; due?: string | null; how?: string; reference?: string | null; billed?: number; received?: number; balance?: number; note?: string }) => [
      s.buyer.code, s.buyer.name, on, type, c.bills ?? "", c.due ?? "", c.how ?? "", c.reference ?? "",
      c.billed === undefined ? "" : c.billed / 100, c.received === undefined ? "" : c.received / 100, c.balance === undefined ? "" : c.balance / 100,
      [all.demo && "Demo data", c.note].filter(Boolean).join(". "),
    ];
    return [
      row(s.from, "Opening balance", { balance: s.openingPaise }),
      ...s.entries.map((e) => e.kind === "bill"
        ? row(e.on, "Bill", { bills: e.bills[0]!.number, due: e.dueOn, billed: e.billedPaise, balance: e.balancePaise })
        : row(e.on, "Payment", {
          bills: e.bills.map((b) => (e.bills.length > 1 ? `${b.number} (${(b.paise / 100).toFixed(2)})` : b.number)).join("; "),
          how: HOW[e.how!], reference: e.reference, received: e.receivedPaise, balance: e.balancePaise,
          note: [e.unusedPaise && `${(e.unusedPaise / 100).toFixed(2)} not used on a bill`, e.how === "undated" && "Shown on the bill's date"].filter(Boolean).join(". "),
        })),
      ...s.notes.undone.map((u) => row(u.on, "Undone payment", { note: `${(u.paise / 100).toFixed(2)} not counted, undone on ${u.undoneOn}: ${u.reason}` })),
      row(s.to, "Closing balance", { balance: s.closingPaise }),
    ];
  });
  // The first character tells Excel that this is UTF-8, so names in Hindi and Gujarati are readable.
  return "\ufeff" + Papa.unparse(
    { fields: ["Buyer code", "Buyer name", "Date", "Type", "Bills", "Due date", "How paid", "Reference", "Billed (INR)", "Received (INR)", "Balance (INR)", "Note"], data: rows },
    { escapeFormulae: FORMULA, newline: "\r\n" },
  );
}

// ponytail: the newest 10,000 entries in one file. The dates on the page reach older ones.
export const HISTORY_CSV_ROWS = 10_000;
const WHO = { owner: "Owner", member: "Team", buyer: "Buyer", gateway: "Payment or phone company", system: "Rinmukti", unknown: "Not known" };
export function historyCsv(rows: HistoryRow[]): string {
  return "\ufeff" + Papa.unparse({
    fields: ["Time (IST)", "Who", "What happened", "Details", "Buyer code", "Buyer name", "Bill"],
    data: rows.map((r) => {
      const [who, { text, detail }] = [historyActor(r.actor), describeHistory(r.action, r.payload, "en")];
      return [new Date(r.at).toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }), [WHO[who.kind], who.id, who.name].filter(Boolean).join(" "), text, detail ?? "", r.buyerCode ?? "", r.buyerName ?? "", r.invoiceNumber ?? ""];
    }),
  }, { escapeFormulae: FORMULA, newline: "\r\n" });
}
