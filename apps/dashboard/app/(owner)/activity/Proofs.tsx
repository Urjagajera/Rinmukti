"use client";
import Link from "next/link";
import { useActionState } from "react";
import { useLabels } from "@/components/LabelsProvider";
import { inrExact as inr, ist } from "@/lib/format";
import type { PaymentProof } from "../../../../../packages/db/src/paymentProofs";
import { answerProof } from "./proofActions";

/** M86: what buyers say they paid outside the link. Nothing here counts as paid until a person finds the money. */
export function Proofs({ proofs, today, mayAnswer, publicUrl }: { proofs: PaymentProof[]; today: string; mayAnswer: boolean; publicUrl: string }) {
  const { t } = useLabels();
  const waiting = proofs.filter((p) => p.state === "waiting");
  const done = proofs.filter((p) => p.state !== "waiting");
  if (!proofs.length) return null;
  return <section className="card proofs" id="proofs" aria-labelledby="proofs-title">
    <h2 id="proofs-title">{t("Payment proofs from buyers")}</h2>
    {waiting.length ? <>
      <p className="hint">{t("A proof is only a claim. Find the money in your bank account or cash first. Reminders for these bills wait for your answer.")}</p>
      <ul>{waiting.map((p) => <li key={p.id}><Waiting p={p} today={today} mayAnswer={mayAnswer}/></li>)}</ul>
    </> : <p className="hint">{t("Nothing to check.")}</p>}
    {done.length > 0 && <details><summary>{t("Answered")} ({done.length})</summary>
      <table><tbody>{done.map((p) => <tr key={p.id}>
        <td><Link href={`/buyers/${encodeURIComponent(p.buyerCode)}`}>{p.buyerName}</Link><div className="hint">{p.bills.map((b) => b.number).join(", ")}{p.answer && ` · ${p.answer}`}</div></td>
        <td className="num">{inr(p.paise / 100)}</td>
        <td>{t(p.state === "verified" ? "Verified" : "Not accepted")}
          <div className="hint"><a href={`/activity/proof/${p.id}`}>{t("Open the file")}</a>{p.signature && <> · <a href={`${publicUrl}/v/${p.signature}`} target="_blank" rel="noreferrer">{t("Signed record")}</a></>}</div></td>
      </tr>)}</tbody></table></details>}
  </section>;
}

function Waiting({ p, today, mayAnswer }: { p: PaymentProof; today: string; mayAnswer: boolean }) {
  const { t } = useLabels();
  const [yes, accept, saving] = useActionState(answerProof.bind(null, p.id, true), {});
  const [no, refuse, refusing] = useActionState(answerProof.bind(null, p.id, false), {});
  const v = yes.values ?? { method: p.method, amount: String(p.paise / 100), paidOn: p.paidOn, reference: p.reference ?? "" };
  const file = `/activity/proof/${p.id}`;
  return <>
    <a className="proof-file" href={file} target="_blank" rel="noreferrer">
      {/* A private file behind the sign-in: the image service cannot fetch it. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {p.image ? <img src={file} alt={t("Proof from {name}", { name: p.buyerName })} loading="lazy"/> : <span>{t("Open the PDF")}</span>}
    </a>
    <div>
      <p><Link href={`/buyers/${encodeURIComponent(p.buyerCode)}`}><strong>{p.buyerName}</strong></Link> · <strong>{inr(p.paise / 100)}</strong><br/>
        <span className="hint">{t("Sent {time}", { time: ist(p.sentAt) })} · {p.bills.map((b, n) => <span key={b.id}>{n > 0 && ", "}<Link href={`/receivables/${b.id}`}>{b.number}</Link> ({t("{amount} left", { amount: inr(b.owedPaise / 100) })})</span>)}</span></p>
      {p.recorded && <p className="banner good">{t("Your records already have this payment, with the same amount and bank reference. Signing will not count it twice.")}</p>}
      {mayAnswer && <>
        <form action={accept} className="bill-form" key={`yes${JSON.stringify(yes)}`}>
          {yes.error && <div role="alert" className="banner critical">{yes.error}</div>}
          {yes.question && <div role="alert" className="banner warning"><p>{yes.question} {t("If this is the same money, do not record it again.")}</p>
            <label className="tick"><input type="checkbox" name="separate" required/> {t("This is a different payment")}</label></div>}
          {p.recorded ? Object.entries(v).map(([k, x]) => <input key={k} type="hidden" name={k} value={x}/>) : <>
            <label>{t("How it came")}<select name="method" defaultValue={v.method}><option value="bank">{t("Bank transfer or cheque")}</option><option value="cash">{t("Cash")}</option></select></label>
            <label>{t("Amount received (₹)")}<input name="amount" required inputMode="decimal" maxLength={40} autoComplete="off" defaultValue={v.amount}/></label>
            <label>{t("Date received")}<input type="date" name="paidOn" required max={today} defaultValue={v.paidOn}/></label>
            <label>{t("UTR or cheque number, not for cash")}<input name="reference" maxLength={60} autoComplete="off" defaultValue={v.reference}/></label>
          </>}
          <label className="tick"><input type="checkbox" name="received" required/> {t("I have this money. I did not only look at the buyer's file.")}</label>
          <button type="submit" disabled={saving}>{saving ? t("Saving…") : t("Verify and sign")}</button>
        </form>
        <details open={no.error ? true : undefined}><summary>{t("Money not found")}</summary>
          <form action={refuse} className="undo" key={`no${JSON.stringify(no)}`}>
            {no.error && <div role="alert" className="banner critical">{no.error}</div>}
            <label>{t("What the buyer will read")}<input name="answer" required minLength={3} maxLength={300} placeholder={t("No transfer with this number has reached us")} defaultValue={no.values?.answer}/></label>
            <button type="submit" className="ghost" disabled={refusing}>{t("Do not accept")}</button>
          </form></details>
      </>}
    </div>
  </>;
}
