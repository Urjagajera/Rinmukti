import { UploadForm } from "./UploadForm";

export default function UploadPage() {
  return (
    <>
      <div className="topbar">
        <div>
          <h1>Upload invoices</h1>
          <p className="sub">
            Use the file your books already give you: Excel or CSV from Tally, Busy, Vyapar or your own sheet. In Tally, the
            Bills Receivable report works well.
          </p>
        </div>
      </div>
      <UploadForm />
      <p className="hint" style={{ marginTop: 16, maxWidth: 640 }}>
        Uploading the same bills again is safe: nothing is counted twice, and a payment already received is never undone by an
        older file.
      </p>
    </>
  );
}
