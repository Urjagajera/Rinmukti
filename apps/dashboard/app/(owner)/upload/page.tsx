import { Only } from "@/components/Only";
import Link from "next/link";
import { ownerGet } from "@/lib/ownerApi";
import type { SetupAnswers } from "../../../../../packages/core/src/setup";
import { UploadForm } from "./UploadForm";

const BOOKS: Record<NonNullable<SetupAnswers["books"]>, React.ReactNode> = {
  TALLY: <>From Tally, export <strong>Bills Receivable</strong> with one row per bill, then choose the file below. <a download href="/samples/tally-receivables.csv">See a Tally example</a></>,
  ZOHO: <>From Zoho Books, export your <strong>Invoices</strong> as a CSV, then choose the file below. <a download href="/samples/zoho-invoices.csv">See a Zoho example</a></>,
  EXCEL: <>Use one row per bill with the bill number, buyer, date and amount. You match the columns after choosing the file.</>,
  PAPER: <><Link href="/receivables/new">Type in one bill</Link>, or choose a clear photo or scan of a bill below.</>,
};

export default async function UploadPage() {
  const { answers } = await ownerGet<{ answers: SetupAnswers }>("/api/owner/setup");
  return (
    <>
      <div className="topbar">
        <div>
          <h1>Upload bills</h1>
          <p className="sub">
            Upload one row per bill from Tally, Zoho Books or Excel. For a scan, use one unpaid INR invoice
            per single-page PDF, JPEG or PNG with English labels.
          </p>
        </div>
      </div>
      {answers.books && <div className="banner good">{BOOKS[answers.books]}</div>}
      <p>Try a sample · <a download href="/samples/invoice.pdf">Invoice PDF</a>
        {" · "} <a download href="/samples/tally-receivables.csv">Tally CSV</a>
        {" · "}<a download href="/samples/zoho-invoices.csv">Zoho Books CSV</a></p>
      <Only may="bills" locked><UploadForm /></Only>
      <p className="hint" style={{ marginTop: 16, maxWidth: 640 }}>
        Spreadsheets can update existing bills. Scans only create new bills. Check all amounts against the original before saving.
      </p>
    </>
  );
}
