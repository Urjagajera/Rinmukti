import Link from "next/link";
import { day } from "@/components/owner";
import { Picker } from "@/components/Picker";
import { inrExact } from "@/lib/format";
import { getLabels } from "@/lib/lang";
import { ownerGet } from "@/lib/ownerApi";
import { STATUS_LABEL } from "@/lib/ownerTypes";
import type { RecoveryFile, RecoveryQueue } from "../../../../../packages/db/src/recovery";
import styles from "./recovery.module.css";

type Desk = RecoveryQueue & { file: RecoveryFile | null };

export default async function Recovery({ searchParams }: { searchParams: Promise<{ invoice?: string }> }) {
  const { lang, t } = await getLabels();
  const { invoice } = await searchParams;
  const { bills, soonest, file } = await ownerGet<Desk>("/api/owner/recovery" + (invoice === undefined ? "" : "?invoice=" + encodeURIComponent(invoice)));
  const byId = new Map(bills.map((b) => [b.id, b]));
  const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  /** What this buyer did before, in one line. */
  const why = (s: RecoveryQueue["soonest"][number]) => [
    s.promised && t("Promised this date"),
    s.usual !== null && (s.usual > 0 ? t("Usually pays {n} days after the due date", { n: s.usual }) : t("Usually pays by the due date")),
    s.of > 0 && t("{onTime} of the last {of} bills paid on time", { onTime: s.onTime, of: s.of }),
  ].filter(Boolean).join(" · ");
  const open = (id: number) => `/recovery?invoice=${id}#file`;
  return <>
    <div className="topbar"><div><h1>{t("Recovery assistant")}</h1>
      <p className="sub">{t("Where to start, and a file of what happened on each unpaid bill.")}</p></div></div>
    {bills.length === 0 ? <p className="card">{t("No unpaid bills to review.")}</p> : <>
      <section className="card">
        <h2>{t("Likely to be paid soonest")}</h2>
        {soonest.length === 0 ? <p>{t("No buyer with an unpaid bill has paid three bills yet, so there is nothing to go on. Choose a bill below.")}</p> : <>
          <p className="hint">{t("Based on when each buyer paid before. An estimate, not a promise. A short reminder now may be enough.")}</p>
          <ol className={styles.soonest}>{soonest.map((s) => {
            const b = byId.get(s.id)!;
            return <li key={s.id}><Link href={open(s.id)} aria-current={file?.invoice.id === s.id ? "true" : undefined}>
              <span><strong>{b.buyer}</strong><small>{b.bill} · {why(s)}</small></span>
              <span className={styles.figure}><strong>{inrExact(b.owed)}</strong><small>{t("Around {date}", { date: day(s.expected, lang) })}</small></span>
            </Link></li>;
          })}</ol>
        </>}
      </section>
      <div id="file" className={styles.anchor}>
        <Picker label={t("Search buyer or bill")} current={file ? String(file.invoice.id) : undefined}
          filters={[{ value: "all", label: t("All unpaid bills ({n})", { n: bills.length }) }, { value: "late", label: t("Overdue") }, { value: "promised", label: t("Promised") }, { value: "disputed", label: t("In dispute") }]}
          items={bills.map((b) => ({
            id: String(b.id), href: open(b.id), name: b.buyer,
            lines: [`${b.bill} · ${b.code}`, `${inrExact(b.owed)} · ${t("Due {date}", { date: day(b.due, lang) })}`],
            groups: [b.due < today ? "late" : "", b.status === "promise_to_pay" ? "promised" : "", b.status === "disputed" ? "disputed" : ""],
          }))}>
          {file ? <Review {...file}/> : <p role="alert" className="card">{t("This bill is unavailable. Choose another unpaid bill.")}</p>}
        </Picker>
      </div>
    </>}
  </>;
}

async function Review({ invoice: b, events, proof, advice }: RecoveryFile) {
  const { lang, t, say } = await getLabels();
  const words = (detail: string) => detail.split(" · ").map(say).join(" · ").replace(/\d{4}-\d{2}-\d{2}/g, (d) => day(d, lang));
  return <div className={styles.stack}>
    <section className={`card ${styles.stack}`}>
      <div className={styles.row}>
        <div><h2><Link href={`/receivables/${b.id}`}>{b.bill}</Link> · {b.buyer}</h2>
          <div className="sub">{say(STATUS_LABEL[b.status] ?? b.status)} · {b.late ? t("{late} days overdue", { late: b.late }) : t("Due {due}", { due: day(b.due, lang) })}</div></div>
        <a className="button" href={`/recovery/${b.id}`} download>{t("Download PDF")}</a>
      </div>
      <div className={styles.stats}>
        {([["Outstanding", b.balance], ["Invoice total", b.total], ["Received", b.paid]] as const).map(([label, value]) => <div key={label}>{t(label)}<strong>{inrExact(Number(value))}</strong></div>)}
      </div>
      <div><strong>{t("Suggested next step")}</strong><p>{say(advice)}</p></div>
    </section>
    <section className="card">
      <h2>{t("What happened so far")}</h2>
      {!events.length && <p>{t("Nothing recorded yet.")}</p>}
      <ol className={styles.events}>{events.map((e, i) => <li key={i}><small>{day(e.at.slice(0, 10), lang)}{e.at.slice(10)}</small><span><strong>{say(e.kind)}</strong> {words(e.detail)}</span></li>)}</ol>
    </section>
    <section className="card">
      <h2>{t("Proof of delivery")}</h2>
      {!proof.length && <p>{t("None attached.")}</p>}
      {proof.map((p) => <p key={p.id}><a href={`/disputes/proof/${p.id}`} download>{p.filename}</a> <span className="hint">{say(p.kind)} · {day(p.added.slice(0, 10), lang)}</span></p>)}
      <Link href="/disputes">{t("Add proof or review a dispute")}</Link>
    </section>
  </div>;
}
