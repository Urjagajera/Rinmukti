import { STATUS_LABEL } from "@/lib/ownerTypes";
import { getLabels } from "@/lib/lang";
import Link from "next/link";
import { ownerGet } from "@/lib/ownerApi";
import type { RecoveryFile } from "../../../../../packages/db/src/recovery";
import styles from "./recovery.module.css";

type Desk = { bills: { id: number; buyer: string; bill: string; due: string }[]; file: RecoveryFile | null };
const money = (n: string) => Number(n).toLocaleString("en-IN", { style: "currency", currency: "INR" });

export default async function Recovery({ searchParams }: { searchParams: Promise<{ invoice?: string }> }) {
  const { t } = await getLabels();
  const { invoice } = await searchParams;
  const { bills, file } = await ownerGet<Desk>(
    "/api/owner/recovery" + (invoice === undefined ? "" : "?invoice=" + encodeURIComponent(invoice)),
  );
  return (
    <div className={styles.stack}>
      <div>
        <h1>{t("Recovery assistant")}</h1>
        <p className="sub">{t("Review an unpaid bill and prepare a private draft for your records.")}</p>
      </div>
      {bills.length > 0 ? (<form className={styles.choose} action="/recovery">
          <label>{t("Unpaid bill · oldest due first")}<select key={file?.invoice.id} name="invoice" defaultValue={file?.invoice.id} required>
              {bills.map((b) => (<option key={b.id} value={b.id}>{t("{bill} · {buyer} · due {due}", { bill: b.bill, buyer: b.buyer, due: b.due })}</option>))}
            </select>
          </label>
          <button>{t("Review bill")}</button>
        </form>) : (<p className="card">{t("No unpaid bills to review.")}</p>)}
      {file ? (<Review {...file} />) : (bills.length > 0 && <p role="alert">{t("This bill is unavailable. Choose another unpaid bill.")}</p>)}
    </div>
  );
}

async function Review({ invoice: b, events, proof, today, advice }: RecoveryFile) {
  const { t, say } = await getLabels();
  return (
    <>
      <section className={`card ${styles.stack}`}>
        <div className={styles.row}>
          <div>
            <h2>
              {b.buyer} · {b.bill}
            </h2>
            <div className="sub">
              {b.seller} · {say(STATUS_LABEL[b.status] ?? b.status)} · {b.late ? t("{late} days overdue", { late: b.late }) : t("Due {due}", { due: b.due })}
            </div>
          </div>
          <a className="button" href={`/recovery/${b.id}`} download>{t("Download draft PDF")}</a>
        </div>
        <div className={styles.stats}>
          {[
            ["Outstanding", b.balance],
            ["Invoice total", b.total],
            ["Recorded payments", b.paid],
          ].map(([label, value]) => (<div key={label}>
              {say(label as string)}
              <strong>{money(value)}</strong>
            </div>))}
        </div>
        <div className="hint">{t("Issued {issued} · Accepted {accepted} · Due {due}{estimate}", { issued: b.issued, accepted: b.accepted, due: b.due, estimate: (b.estimate && ` · ${t("Estimated payment {estimate}", { estimate: b.estimate })}`) || "" })}</div>
        <div>
          <strong>{t("Suggested next step")}</strong>
          <p>{say(advice)}</p>
        </div>
        <div className="hint">{t("As of {today} IST. Downloading refreshes the records. It sends no message and files no claim.", { today })}</div>
      </section>
      <div className={styles.columns}>
        <section className="card">
          <h2>{t("Invoice history")}</h2>
          <p className="hint">{t("Times in IST. Contact attempts do not establish delivery.")}</p>
          {!events.length && <p>{t("No events recorded.")}</p>}
          {events.map((e, i) => (<div className={styles.event} key={i}>
              <small>{e.at}</small>
              <strong>{say(e.kind)}</strong>
              <span>{say(e.detail)}</span>
            </div>))}
        </section>
        <section className="card">
          <h2>{t("Delivery evidence")}</h2>
          <p className="hint">{t("The PDF lists references and checksums. Download originals separately.")}</p>
          {!proof.length && <p>{t("No delivery records attached.")}</p>}
          {proof.map((p) => (<div className={styles.event} key={p.id}>
              <small>
                #{p.id} · {p.added} IST
              </small>
              <strong>{say(p.kind)}</strong>
              <a href={`/disputes/proof/${p.id}`} download>
                {p.filename}
              </a>
            </div>))}
          <Link href="/disputes">{t("Manage disputes and evidence")}</Link>
        </section>
      </div>
    </>
  );
}
