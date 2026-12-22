import Link from "next/link";
import { ownerGet } from "@/lib/ownerApi";
import type { RecoveryFile } from "../../../../../packages/db/src/recovery";
import styles from "./recovery.module.css";

type Desk = { bills: { id: number; buyer: string; bill: string; due: string }[]; file: RecoveryFile | null };
const money = (n: string) => Number(n).toLocaleString("en-IN", { style: "currency", currency: "INR" });

export default async function Recovery({ searchParams }: { searchParams: Promise<{ invoice?: string }> }) {
  const { invoice } = await searchParams;
  const { bills, file } = await ownerGet<Desk>(
    "/api/owner/recovery" + (invoice === undefined ? "" : "?invoice=" + encodeURIComponent(invoice)),
  );
  return (
    <div className={styles.stack}>
      <div>
        <h1>Recovery assistant</h1>
        <p className="sub">Review an unpaid bill and prepare a private draft for your records.</p>
      </div>
      {bills.length > 0 ? (
        <form className={styles.choose} action="/recovery">
          <label>
            Unpaid bill · oldest due first
            <select key={file?.invoice.id} name="invoice" defaultValue={file?.invoice.id} required>
              {bills.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.bill} · {b.buyer} · due {b.due}
                </option>
              ))}
            </select>
          </label>
          <button>Review bill</button>
        </form>
      ) : (
        <p className="card">No unpaid bills to review.</p>
      )}
      {file ? (
        <Review {...file} />
      ) : (
        bills.length > 0 && <p role="alert">This bill is unavailable. Choose another unpaid bill.</p>
      )}
    </div>
  );
}

function Review({ invoice: b, events, proof, today, advice }: RecoveryFile) {
  return (
    <>
      <section className={`card ${styles.stack}`}>
        <div className={styles.row}>
          <div>
            <h2>
              {b.buyer} · {b.bill}
            </h2>
            <div className="sub">
              {b.seller} · {b.status.replaceAll("_", " ")} · {b.late ? b.late + " days overdue" : "Due " + b.due}
            </div>
          </div>
          <a className="button" href={`/recovery/${b.id}`} download>
            Download draft PDF
          </a>
        </div>
        <div className={styles.stats}>
          {[
            ["Outstanding", b.balance],
            ["Invoice total", b.total],
            ["Recorded payments", b.paid],
          ].map(([label, value]) => (
            <div key={label}>
              {label}
              <strong>{money(value)}</strong>
            </div>
          ))}
        </div>
        <div className="hint">
          Issued {b.issued} · Accepted {b.accepted} · Due {b.due}
          {b.estimate && ` · Estimated payment ${b.estimate}`}
        </div>
        <div>
          <strong>Suggested next step</strong>
          <p>{advice}</p>
        </div>
        <div className="hint">
          As of {today} IST. Downloading refreshes the records. It sends no message and files no claim.
        </div>
      </section>
      <div className={styles.columns}>
        <section className="card">
          <h2>Invoice history</h2>
          <p className="hint">Times in IST. Contact attempts do not establish delivery.</p>
          {!events.length && <p>No events recorded.</p>}
          {events.map((e, i) => (
            <div className={styles.event} key={i}>
              <small>{e.at}</small>
              <strong>{e.kind}</strong>
              <span>{e.detail}</span>
            </div>
          ))}
        </section>
        <section className="card">
          <h2>Delivery evidence</h2>
          <p className="hint">The PDF lists references and checksums. Download originals separately.</p>
          {!proof.length && <p>No delivery records attached.</p>}
          {proof.map((p) => (
            <div className={styles.event} key={p.id}>
              <small>
                #{p.id} · {p.added} IST
              </small>
              <strong>{p.kind}</strong>
              <a href={`/disputes/proof/${p.id}`} download>
                {p.filename}
              </a>
            </div>
          ))}
          <Link href="/disputes">Manage disputes and evidence</Link>
        </section>
      </div>
    </>
  );
}
