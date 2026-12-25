import type { PublicKey } from "./i18nPublic";

/** Words that appear in an upload's reasons (packages/core/src/tableImport.ts), and what to do. A test checks that they still do. */
export const IMPORT_HELP: ReadonlyArray<{ says: string; fix: PublicKey }> = [
  { says: "is not a date", fix: "Write the date as day-month-year, such as 05-12-2026." },
  { says: "is not an amount", fix: "Write only the number, such as 125000 or 1,25,000." },
  { says: "Due date: is empty", fix: "Type the due date, or enter your usual days of credit in step 1 of the upload." },
  { says: "is before the bill date", fix: "Check both dates. Day and month are often swapped." },
  { says: "is empty, but the bill is fully paid", fix: "Add the date the last payment came in, or leave the bill out if it was settled long ago." },
  { says: "is a credit (minus) amount", fix: "This is money you owe the buyer, not a bill. Leave it out." },
  { says: "rows with different details", fix: "Your file has one line per item. Export one line per bill, with the bill total." },
  { says: "repeats row", fix: "Nothing. The same bill was in the file twice and was counted once." },
];
