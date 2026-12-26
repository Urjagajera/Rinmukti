import { Only } from "@/components/Only";
import Link from "next/link";
import type { Translate } from "@/lib/i18n";
import { getLabels } from "@/lib/lang";
import { ownerGet } from "@/lib/ownerApi";
import type { SetupAnswers } from "../../../../../packages/core/src/setup";
import { UploadForm } from "./UploadForm";

const BOOKS: Record<NonNullable<SetupAnswers["books"]>, (t: Translate) => React.ReactNode> = {
  TALLY: (t) => <>{t("From Tally, export Bills Receivable with one row per bill, then choose the file below.")} <a download href="/samples/tally-receivables.csv">{t("See a Tally example")}</a></>,
  ZOHO: (t) => <>{t("From Zoho Books, export your Invoices as a CSV, then choose the file below.")} <a download href="/samples/zoho-invoices.csv">{t("See a Zoho example")}</a></>,
  EXCEL: (t) => t("Use one row per bill with the bill number, buyer, date and amount. You match the columns after choosing the file."),
  PAPER: (t) => <><Link href="/receivables/new">{t("Type in one bill")}</Link>. {t("Or choose a clear photo or scan of a bill below.")}</>,
};

export default async function UploadPage() {
  const { answers } = await ownerGet<{ answers: SetupAnswers }>("/api/owner/setup");
  const { lang, t } = await getLabels();
  return (
    <>
      <div className="topbar">
        <div>
          <h1>{t("Upload bills")}</h1>
          <p className="sub">
            {t("Upload one row per bill from Tally, Zoho Books or Excel. For a scan, use one unpaid INR invoice per single-page PDF, JPEG or PNG with English labels.")}
          </p>
        </div>
      </div>
      {answers.books && <div className="banner good">{BOOKS[answers.books](t)}</div>}
      <Only may="bills"><p>{t("Upload every week?")} <Link href="/settings/books">{t("Connect Tally or Zoho Books instead")}</Link></p></Only>
      <p>{t("Try a sample")} · <a download href="/samples/invoice.pdf">{t("Invoice PDF")}</a>
        {" · "} <a download href="/samples/tally-receivables.csv">Tally CSV</a>
        {" · "}<a download href="/samples/zoho-invoices.csv">Zoho Books CSV</a></p>
      <Only may="bills" locked><UploadForm lang={lang} /></Only>
      <p className="hint" style={{ marginTop: 16, maxWidth: 640 }}>
        {t("Spreadsheets can update existing bills. Scans only create new bills. Check all amounts against the original before saving.")}
      </p>
    </>
  );
}
