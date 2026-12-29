"use client";

import Link from "next/link";
import { useActionState } from "react";
import { useLabels } from "@/components/LabelsProvider";
import type { BuyerIdentity } from "../../../../../../packages/db/src/buyerIdentity";

type Save = (previous: string, fd: FormData) => Promise<string>;
export function IdentityReview({ data, code, save }: { data: BuyerIdentity; code: string; save: Save }) {
  const { t, lang } = useLabels();
  const [result, action, busy] = useActionState(save, "");
  const date = (iso: string) => new Date(iso).toLocaleString(lang+"-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
  const source = { gst: t("GST portal"), pan: t("PAN portal"), comparison: t("Local PAN comparison"),
    duplicate: t("Duplicate review"), provider: t("External provider") };
  const outcome = { match: t("PAN matches the saved GSTIN."), mismatch: t("Details differ. Review the documents."),
    checked: t("Manually checked"), unavailable: t("Check unavailable"), verified: t("Provider verified"), dismissed: t("Marked as separate buyers") };
  const edit = (id: string) => "/buyers/"+encodeURIComponent(id)+"?edit=1";
  return <details className="contact" open={data.duplicates.length > 0 || !!result}>
    <summary><strong>{t("Identity checks")}</strong> · {data.duplicates.length ? t("Possible duplicate") : t("Review details")}</summary>
    <p>{t("Buyer")} · {data.name}<br/>{t("Legal name")} · {data.legalName ?? "—"}</p>
    <p>{t("Local GSTIN format")} · {data.format === "valid" ? t("Format looks right. Identity is unverified by this check.") :
      data.format === "missing" ? t("No GSTIN saved") : t("Invalid GSTIN format")} · {date(data.asOf)}</p>
    <p>{data.gstin} <Link href={edit(code)}>{t("Edit details")}</Link></p>
    {data.duplicates.map(other => <form key={other.code} action={action}>
      <input type="hidden" name="source" value="duplicate"/>
      <input type="hidden" name="other" value={other.code}/>
      <input type="hidden" name="otherVersion" value={other.version}/>
      <p>{t("Same GSTIN as")} <Link href={edit(other.code)}>{other.name} ({other.code})</Link></p>
      <button className="button ghost" disabled={busy}>{t("Mark as separate buyers")}</button>
    </form>)}
    {data.format === "valid" && <>
      <details>
        <summary>{t("Compare PAN with saved GSTIN")}</summary>
        <p className="hint">{t("Only use this if you have a separate PAN to compare. We discard the entry after comparison. This does not verify identity.")}</p>
        <form action={action} className="bill-form" autoComplete="off">
          <input type="hidden" name="source" value="comparison"/>
          <label>PAN<input name="pan" type="password" autoComplete="off" required maxLength={10} minLength={10}/></label>
          <button disabled={busy}>{t("Compare PAN")}</button>
        </form>
      </details>
      <details>
        <summary>{t("Record a manual check")}</summary>
        <p className="hint">{t("Check the saved GSTIN or its PAN on the official portal. Keep passwords and one-time codes there.")}</p>
        <p><a href="https://tutorial.gst.gov.in/userguide/taxpayersdashboard/Search_Taxpayer.htm" target="_blank" rel="noreferrer">{t("GST guide")}</a> · <a href="https://www.incometax.gov.in/iec/foportal/help/how-to-verify-pan" target="_blank" rel="noreferrer">{t("PAN guide")}</a></p>
        <form action={action} className="bill-form">
          <label>{t("Source")}<select name="source" required defaultValue=""><option value="">—</option><option value="gst">{source.gst}</option><option value="pan">{source.pan}</option></select></label>
          <label>{t("Result")}<select name="outcome" required defaultValue=""><option value="">—</option>
            <option value="checked">{t("I checked and the details match")}</option>
            <option value="mismatch">{outcome.mismatch}</option><option value="unavailable">{outcome.unavailable}</option>
          </select></label>
          <button disabled={busy}>{t("Save check")}</button>
        </form>
      </details>
    </>}
    <p role="status">{!busy && result && (result === "invalid" ? t("Check the PAN format.") :
      result === "stale" ? t("Buyer details changed. Reload and check again.") :
      outcome[result as keyof typeof outcome] ?? t("Could not save this check."))}</p>
    {data.history.length > 0 && <>
      <strong>{t("Latest checks")}</strong>
      <ol>{data.history.map((h,i) => <li key={i}>
        {h.stale && <strong>{t("Outdated after an edit")} · </strong>}{source[h.source]} · {outcome[h.outcome]} {h.other}
        <div className="hint">{date(h.at)} · {h.actor}</div>
      </li>)}</ol>
    </>}
  </details>;
}
