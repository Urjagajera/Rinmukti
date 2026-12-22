import { UploadForm } from "./UploadForm";

export default function UploadPage() {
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
      <p>Try a sample · <a download href="/samples/invoice.pdf">Invoice PDF</a>
        {" · "} <a download href="/samples/tally-receivables.csv">Tally CSV</a>
        {" · "}<a download href="/samples/zoho-invoices.csv">Zoho Books CSV</a></p>
      <UploadForm />
      <p className="hint" style={{ marginTop: 16, maxWidth: 640 }}>
        Spreadsheets can update existing bills. Scans only create new bills. Check all amounts against the original before saving.
      </p>
    </>
  );
}
