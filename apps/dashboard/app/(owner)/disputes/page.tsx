import { Only } from "@/components/Only";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import { maxUploadMb } from "@/lib/limits";
import styles from "./disputes.module.css";

type Ticket = {
  id: number;
  invoice: number;
  name: string;
  bill: string;
  balance: number;
  reason: string;
  details: string;
  opened: string;
  reviewed: string | null;
  closed: string | null;
  response: string | null;
  status: string;
};
type Proof = { id: number; invoice: number; filename: string; kind: string; added: string; bytes: number };
type Desk = {
  cases: Ticket[];
  files: Proof[];
  bills: { id: number; bill: string; name: string }[];
  proofKinds: string[];
  maxProof: number;
};
const when = (at: string) =>
  new Date(at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) + " IST";
const money = (n: number) => (n / 100).toLocaleString("en-IN", { style: "currency", currency: "INR" });

function finish(error: string, success: string) {
  if (error) redirect("/disputes?error=" + encodeURIComponent(error));
  revalidatePath("/", "layout");
  redirect("/disputes?saved=" + success);
}

async function review(form: FormData) {
  "use server";
  const id = Number(form.get("id"));
  const resolve = form.get("action") === "resolve";
  const result = await ownerPost(`/api/owner/disputes/${id}/review`, { resolve, response: form.get("response") });
  finish(
    result.ok ? "" : (result.message ?? "Write a response of 3 to 1,000 characters."),
    resolve ? "resolved" : "updated",
  );
}
async function upload(form: FormData) {
  "use server";
  const file = form.get("proof");
  if (!(file instanceof File) || !file.size || file.size > maxUploadMb() * 1_000_000)
    redirect("/disputes?error=Choose+a+file+within+the+upload+limit.");
  const result = await ownerPost("/api/owner/proof", {
    invoice: Number(form.get("invoice")),
    kind: form.get("kind"),
    name: file.name,
    data: Buffer.from(await file.arrayBuffer()).toString("base64"),
  });
  finish(result.ok ? "" : (result.message ?? "Upload failed. Check the size and file type."), "attached");
}

function Attach({ desk, ticket }: { desk: Desk; ticket?: Ticket }) {
  return (
    <details className={styles.attach}>
      <summary>Attach proof of delivery</summary>
      <form action={upload} className={styles.stack}>
        {ticket ? (
          <input type="hidden" name="invoice" value={ticket.invoice} />
        ) : (
          <label>
            Bill
            <select name="invoice" required defaultValue="">
              <option value="" disabled>
                Choose a buyer and invoice
              </option>
              {desk.bills.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} · {b.bill}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Document type
          <select name="kind" required>
            {desk.proofKinds.map((kind) => (
              <option key={kind}>{kind}</option>
            ))}
          </select>
        </label>
        <label>
          File
          <input type="file" name="proof" accept="image/png,image/jpeg,application/pdf" required />
        </label>
        <span className="hint">
          PDF, JPEG or PNG up to {Math.min(desk.maxProof / 1_000_000, maxUploadMb())} MB. Only this business can
          download it.
        </span>
        <button>Save proof</button>
      </form>
    </details>
  );
}
function FileLink({ file }: { file: Proof }) {
  return (
    <div className={styles.file}>
      <a href={`/disputes/proof/${file.id}`} download>
        {file.filename}
      </a>
      <div className="hint">
        {file.kind} · {Math.ceil(file.bytes / 1024)} KB · {when(file.added)}
      </div>
    </div>
  );
}

export default async function Disputes({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const { saved, error } = await searchParams;
  const desk = await ownerGet<Desk>("/api/owner/disputes");
  const open = desk.cases.filter((t) => !t.closed),
    closed = desk.cases.filter((t) => t.closed);
  const bills = new Map(desk.bills.map((b) => [b.id, b]));
  const messages: Record<string, string> = {
    attached: "Proof saved to the invoice.",
    resolved: "Dispute resolved. The buyer can see your decision.",
    updated: "Response saved. Collections remain paused.",
  };
  function card(t: Ticket) {
    const files = desk.files.filter((f) => f.invoice === t.invoice);
    return (
      <article className={`card ${styles.stack}`} key={t.id}>
        <div className={styles.row}>
          <strong>
            #{t.id} · {t.bill}
          </strong>
          <span className="hint">{when(t.opened)}</span>
        </div>
        <div className={styles.row}>
          <h2>{t.name}</h2>
          <strong>{money(t.balance)} outstanding</strong>
        </div>
        <div className={styles.report}>
          <strong>{t.reason}</strong>
          <p>{t.details}</p>
        </div>
        {t.response && (
          <div>
            <strong>{t.closed ? "Resolution" : "Latest response"}</strong>
            <p>{t.response}</p>
            <span className="hint">{when(t.reviewed!)}</span>
          </div>
        )}
        {files.map((f) => (
          <FileLink key={f.id} file={f} />
        ))}
        {!t.closed && (
          <Only may="prepare">
            <Attach desk={desk} ticket={t} />
            <form action={review} className={styles.stack}>
              <input name="id" type="hidden" value={t.id} />
              <label>
                Response visible to buyer
                <textarea
                  name="response"
                  rows={3}
                  required
                  minLength={3}
                  maxLength={1000}
                  placeholder="Explain what you found and the next step."
                />
              </label>
              <span className="hint">
                Resolving releases the hold on an unpaid bill. It does not change the balance or restore cancelled
                plans.
              </span>
              <div className={styles.row}>
                <button className="ghost" name="action" value="hold">
                  Reply and keep paused
                </button>
                <Only may="approve"><button name="action" value="resolve">
                  Resolve dispute
                </button></Only>
              </div>
            </form>
          </Only>
        )}
      </article>
    );
  }
  return (
    <>
      <div className="topbar">
        <div>
          <h1>Disputes &amp; delivery</h1>
          <p className="sub">
            {open.length} awaiting review · {money(open.reduce((a, t) => a + t.balance, 0))} on hold
          </p>
        </div>
      </div>
      {error && (
        <div role="alert" className="banner critical">
          {error}
        </div>
      )}
      {saved && Object.hasOwn(messages, saved) && (
        <div role="status" className="banner good">
          {messages[saved]}
        </div>
      )}
      <div className={styles.grid}>
        <section className={styles.stack}>
          <h2>Review queue</h2>
          {!open.length && (
            <div className="card">No open disputes. Buyers can report a problem from their payment page.</div>
          )}
          {open.map(card)}
          <details>
            <summary>Resolved disputes ({closed.length})</summary>
            <div className={styles.stack}>{closed.map(card)}</div>
          </details>
        </section>
        <aside className={`card ${styles.stack}`}>
          <h2>Delivery records</h2>
          <p className="sub">Save evidence against any invoice, even before a dispute.</p>
          <Only may="prepare"><Attach desk={desk} /></Only>
          {desk.files.map((f) => (
            <div key={f.id}>
              <strong>
                {bills.get(f.invoice)?.name} · {bills.get(f.invoice)?.bill}
              </strong>
              <FileLink file={f} />
            </div>
          ))}
        </aside>
      </div>
    </>
  );
}
