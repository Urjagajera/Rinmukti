import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ownerPost } from "@/lib/ownerApi";
import { maxUploadMb } from "@/lib/limits";
import type { ImportResult } from "@/lib/ownerTypes";

async function upload(formData: FormData) {
  "use server";
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) redirect("/upload?error=" + encodeURIComponent("Choose a CSV file first."));
  const mb = maxUploadMb();
  if (file.size > mb * 1_000_000) redirect("/upload?error=" + encodeURIComponent(`The file is over ${mb} MB. Split it and upload each part.`));
  const r = await ownerPost<ImportResult>("/api/owner/invoices/import", { fileName: file.name.slice(0, 200), csv: await file.text() });
  if (!r.ok || !r.data) redirect("/upload?error=" + encodeURIComponent(r.message ?? "The file could not be read."));
  revalidatePath("/", "layout");
  const d = r.data;
  const q = new URLSearchParams({
    rows: String(d.totalRows),
    created: String(d.invoicesCreated),
    updated: String(d.invoicesUpdated),
    skipped: String(d.skipped.length),
    rejected: String(d.rejected.length),
    scored: String(d.scored),
  });
  if (d.duplicateOfBatchId) q.set("dup", "1");
  if (d.rejected.length) q.set("why", d.rejected.slice(0, 10).map((x) => `Row ${x.rowNumber}: ${x.reason}`).join("\n"));
  redirect(`/upload?${q}`);
}

export default async function UploadPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const sp = await searchParams;
  return (
    <>
      <div className="topbar">
        <div>
          <h1>Upload invoices</h1>
          <p className="sub">Export your sales invoices from your books (Tally, Busy, Vyapar, Excel) as CSV and upload them here.</p>
        </div>
      </div>
      {sp.error && <div className="banner critical">{sp.error}</div>}
      {sp.rows && (
        <div className={`banner ${Number(sp.rejected) ? "warning" : "good"}`}>
          {sp.dup ? "This file was uploaded before: nothing new was added. " : ""}
          {sp.rows} rows read: {sp.created} new invoices, {sp.updated} updated, {sp.skipped} already paid and skipped,{" "}
          {sp.rejected} rejected. {sp.scored} open invoices re-scored and their reminders re-planned.
          {sp.why && <pre style={{ whiteSpace: "pre-wrap", margin: "8px 0 0", fontSize: 12 }}>{sp.why}</pre>}
        </div>
      )}
      <form action={upload} className="card" style={{ display: "grid", gap: 12, maxWidth: 560 }}>
        <label>
          CSV file
          <input type="file" name="file" accept=".csv,text/csv" required style={{ display: "block", marginTop: 4, width: "100%" }} />
        </label>
        <button type="submit" style={{ justifySelf: "start" }}>
          Upload
        </button>
        <p className="hint" style={{ margin: 0 }}>
          Uploading the same invoices again is safe: nothing is counted twice, and a payment already received is never undone by
          an older export. Rows with mistakes are listed and left out; the rest are imported.
        </p>
        <details>
          <summary>Columns the file needs</summary>
          <p className="hint">
            Required: invoice_number, buyer_code, buyer_name, buyer_phone, buyer_language (en, hi or gu), buyer_city,
            invoice_date, due_date, amount (dates as YYYY-MM-DD). Optional: buyer_gstin, buyer_contact, buyer_email,
            acceptance_date, agreed_due_date, amount_paid, paid_on, disputed. A sample file: npm run seed:invoices.
          </p>
        </details>
      </form>
    </>
  );
}
