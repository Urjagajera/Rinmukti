import { describe, expect, it } from "vitest";
import { buyerNameKey, findHeader, guessMapping, missingForImport, parseLooseAmount, parseLooseDate, parseLoosePhone, parseTable } from "../src";

const read = (rows: string[][], options = {}) => {
  const h = findHeader(rows);
  return parseTable(rows, h.index, guessMapping(rows[h.index]!), options);
};
const H = ["Bill No.", "Party Name", "Bill Date", "Due Date", "Amount (Rs.)"];

describe("finding the columns", () => {
  it("skips title lines and knows the names Tally, Vyapar and Excel users write", () => {
    const rows = [["Shree Weaves"], ["Bills Receivable"], [], ["Date", "Ref. No.", "Party's Name", "Pending Amount", "Due on", "Overdue by days"]];
    expect(findHeader(rows)).toEqual({ index: 3, matched: 5 });
    expect(guessMapping(rows[3]!)).toEqual({ invoice_date: 0, invoice_number: 1, buyer_name: 2, amount_pending: 3, due_date: 4 });
    expect(guessMapping(["Date", "Invoice No", "Party Name", "Phone No.", "Total Amount", "Received", "Balance Due"])).toEqual({
      invoice_date: 0, invoice_number: 1, buyer_name: 2, buyer_phone: 3, amount: 4, amount_paid: 5, amount_pending: 6,
    });
    expect(guessMapping(["Date", "Particulars", "Voucher Type", "Voucher No.", "Gross Total"])).toEqual({ invoice_date: 0, buyer_name: 1, invoice_number: 3, amount: 4 });
  });

  it("says what is still needed", () => {
    expect(missingForImport({ invoice_number: 0, buyer_name: 1, invoice_date: 2, amount: 3 }, {})).toEqual(["Due date (or the days of credit you give)"]);
    expect(missingForImport({ invoice_number: 0, buyer_name: 1, invoice_date: 2, amount_pending: 3 }, { creditDays: 30 })).toEqual([]);
  });
});

describe("reading values", () => {
  it("dates: day first, month names, Excel numbers; never an impossible date", () => {
    for (const s of ["2026-04-01", "01/04/2026", "1-4-26", "1-Apr-26", "1 April 2026", "46113"]) expect(parseLooseDate(s)).toBe("2026-04-01");
    for (const s of ["31/02/2026", "2026-13-01", "soon", ""]) expect(parseLooseDate(s)).toBeNull();
  });

  it("amounts: Indian commas, rupee sign, Dr; Cr and brackets are minus", () => {
    expect(parseLooseAmount("₹ 1,23,456.50 Dr")).toBe(123456.5);
    expect(parseLooseAmount("Rs. 500")).toBe(500);
    expect(parseLooseAmount("5,000.00 Cr")).toBe(-5000);
    expect(parseLooseAmount("(750)")).toBe(-750);
    expect(parseLooseAmount("12 bags")).toBeNull();
  });

  it("phones and buyer names", () => {
    for (const s of ["98250 12345", "09825012345", "+91-98250-12345", "919825012345", "98250 12345 / 0261 223344"]) expect(parseLoosePhone(s)).toBe("+919825012345");
    expect(parseLoosePhone("12345")).toBeNull();
    expect(buyerNameKey("M/s. Om Textiles")).toBe(buyerNameKey("OM  TEXTILES"));
    expect(buyerNameKey("ઓમ ટેક્સટાઇલ્સ")).not.toBe("");
  });
});

describe("reading a file", () => {
  it("reads a month-first column only when it cannot be day first", () => {
    expect(read([H, ["A1", "Om", "11/05/2026", "11/25/2026", "10"]]).rows[0]).toMatchObject({ invoice_date: "2026-11-05", due_date: "2026-11-25" });
    expect(read([H, ["A1", "Om", "05/11/2026", "12/12/2026", "10"]]).rows[0]).toMatchObject({ invoice_date: "2026-11-05", due_date: "2026-12-12" });
    // Both kinds in one file: the odd one is refused, not turned round.
    const mixed = read([H, ["A1", "Om", "25/11/2026", "26/11/2026", "10"], ["A2", "Om", "11/25/2026", "11/26/2026", "10"]]);
    expect(mixed.rows).toHaveLength(1);
    expect(mixed.rejected[0]!.reason).toContain("is not a date");
  });

  it("leaves out credits, totals and unusable rows with the file's own row number and a plain reason", () => {
    const p = read([["My shop"], H, ["A1", "Om", "1-Nov-26", "", "1,000"], ["A2", "Om", "2-Nov-26", "", "500 Cr"], ["", "Total", "", "", "1,500"], ["A3", "", "3-Nov-26", "", "abc"]], { creditDays: 30 });
    expect(p.rows).toHaveLength(1);
    expect(p.rows[0]).toMatchObject({ rowNumber: 3, due_date: "2026-12-01" });
    expect(p.ignored).toBe(1);
    expect(p.rejected.map((r) => [r.rowNumber, r.reason])).toEqual([
      [4, "Bill amount: is a credit (minus) amount, so nothing to collect"],
      [6, 'Buyer name: is empty; Bill amount: "abc" is not an amount'],
    ]);
  });

  it("does not pick one amount when a bill has a row per item", () => {
    const p = read([H, ["A1", "Om", "1-Nov-26", "1-Dec-26", "100"], ["A1", "Om", "1-Nov-26", "1-Dec-26", "250"], ["A2", "Om", "1-Nov-26", "1-Dec-26", "70"], ["A2", "Om", "1-Nov-26", "1-Dec-26", "70"]]);
    expect(p.rows.map((r) => r.invoice_number)).toEqual(["A2"]);
    expect(p.rejected.map((r) => r.reason)).toEqual([
      expect.stringContaining("one row per bill"), expect.stringContaining("one row per bill"), "Bill number: repeats row 4",
    ]);
  });

  it("works out what was received from total and pending, and marks pending-only files", () => {
    const h = ["Bill No", "Party", "Date", "Due on", "Bill Amount", "Balance"];
    expect(read([h, ["7", "Om", "1-Nov-26", "1-Dec-26", "1000", "400"]]).rows[0]).toMatchObject({ invoice_number: "7", amount: 1000, amount_paid: 600 });
    expect(read([h, ["7", "Om", "1-Nov-26", "1-Dec-26", "1000", "0"]]).rejected[0]!.reason).toContain("fully paid");
    expect(read([h.filter((_, i) => i !== 4), ["7", "Om", "1-Nov-26", "1-Dec-26", "400"]]).rows[0]).toMatchObject({ amount: 400, pendingOnly: true });
  });
});

describe("accounting exports",()=>{
 it("maps Zoho customer and balance fields and rejects invalid statuses and currencies",()=>{
 const result=read([
 ["Invoice Number","Customer Name","Invoice Date","Due Date","Invoice Total","Invoice Balance","Invoice Status","Currency Code","Customer Email"],
 ["Z-1","Demo","01-Dec-26","31-Dec-26","100.25","60","Partially Paid","INR","test@example.com"],
 ["Z-2","Demo","01-Dec-26","31-Dec-26","100","100","Void","INR"],
 ["Z-3","Demo","01-Dec-26","31-Dec-26","100","100","Sent","USD"],
 ["Z-4","Demo","01-Dec-26","31-Dec-26","100","100","Paid","INR"],
 ]);
 expect(result.rows).toHaveLength(1);
 expect(result.rows[0]).toMatchObject({invoice_number:"Z1",buyer_email:"test@example.com",amount_paid:40.25});
 expect(result.rejected.map(x=>x.rowNumber)).toEqual([3,4,5]);
 });
 it("flags non-sales vouchers, conflicting totals and conflicting duplicate due dates",()=>{
 const result=read([
 ["Vch No","Party Ledger Name","Date","Due on","Gross Total","Pending Balance","Received","Vch Type"],
 ["A","Demo","1-Dec-26","2-Dec-26","100","90","10","Receipt"],
 ["B","Demo","1-Dec-26","2-Dec-26","100","90","20","Sales"],
 ["C","Demo","1-Dec-26","2-Dec-26","100","90","10","Sales"],
 ["C","Demo","1-Dec-26","3-Dec-26","100","90","10","Sales"],
 ]);
 expect(result.rows).toHaveLength(0);
 expect(result.rejected.map(r=>r.rowNumber)).toEqual([2,3,4,5]);
 });
});
