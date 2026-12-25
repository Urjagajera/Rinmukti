import type { PublicKey } from "./i18nPublic";

/** Messages an upload can give (packages/core/src/tableImport.ts), and what to do. The page shows them translated; a test checks both. */
export const IMPORT_HELP: ReadonlyArray<{ says: string; fix: PublicKey }> = [
  { says: 'Bill date: "31/31/26" is not a date', fix: "Write the date as day-month-year, such as 05-12-2026." },
  { says: 'Bill amount: "12 lakh" is not an amount', fix: "Write only the number, such as 125000 or 1,25,000." },
  { says: "Due date: is empty", fix: "Type the due date, or enter your usual days of credit in step 1 of the upload." },
  { says: "Due date: is before the bill date", fix: "Check both dates. Day and month are often swapped." },
  { says: "Date fully paid: is empty, but the bill is fully paid", fix: "Add the date the last payment came in, or leave the bill out if it was settled long ago." },
  { says: "Amount still pending: is a credit (minus) amount, so nothing to collect", fix: "This is money you owe the buyer, not a bill. Leave it out." },
  { says: "Bill number: A-101 is on 3 rows with different details; export one row per bill", fix: "Your file has one line per item. Export one line per bill, with the bill total." },
  { says: "Bill number: repeats row 4", fix: "Nothing. The same bill was in the file twice and was counted once." },
];
