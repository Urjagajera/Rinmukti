"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { scanLabels, type ScanDraft, type ScanFields, type CheckedScan } from "../../../../../packages/core/src/scan";
import { localize, translator, type Lang } from "@/lib/i18n";
import { reviewFile } from "./actions";
const money = (n: number) => n.toLocaleString("en-IN", { style: "currency", currency: "INR" });
export function ScanReview({ draft, lang }: { draft: ScanDraft; lang: Lang }) {
  const t = translator(lang);
  const [values, setValues] = useState(draft.fields);
  const [review, setReview] = useState<{ check: CheckedScan; approval: string } | null>(null);
  const [saved, setSaved] = useState<CheckedScan | null>(null);
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  function submit() {
    start(async () => {
      setError("");
      try {
        const fd = new FormData();
        for (const [key, value] of Object.entries(values)) fd.set(key, value);
        fd.set("ticket", review?.approval ?? draft.ticket);
        fd.set("confirm", String(!!review));
        const response = await reviewFile(fd);
        if (!response.data) {
          setError(response.error ?? localize("Check the invoice again.", lang));
          setReview(null);
          return;
        }
        if ("saved" in response.data) setSaved(response.data.saved);
        else setReview(response.data);
      } catch {
        setReview(null);
        setError(localize("Connection interrupted. Check Bills before trying again.", lang));
      }
    });
  }
  if (saved)
    return (
      <div role="status" className="banner good">
        {t("Saved {bill} for {buyer} · {amount} outstanding.", { bill: saved.number, buyer: saved.buyer, amount: money(saved.pending) })}{" "}
        <Link href="/receivables">{t("See your bills")}</Link>
      </div>
    );
  const check = review?.check;
  return (
    <form
      className="card"
      style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr)", gap: 14, overflowWrap: "anywhere" }}
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) submit();
      }}
    >
      <h2>{t("Review the scan")}</h2>
      <p className="sub">
        {t("Compare every field with the original. Fill in missing values. If nothing has been paid, enter the full total as still owed.")}
      </p>
      <details>
        <summary>{t("Text read from the document")}</summary>
        <pre style={{ whiteSpace: "pre-wrap", maxHeight: 230, overflow: "auto" }}>{draft.text}</pre>
      </details>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,250px),1fr))", gap: 14 }}>
        {(Object.keys(scanLabels) as (keyof ScanFields)[]).map((key) => {
          const amount = key.startsWith("amount");
          return (
            <label key={key} style={{ minWidth: 0 }}>
              {localize(scanLabels[key], lang)}
              <input
                type={amount ? "number" : key.endsWith("date") ? "date" : "text"}
                min={amount ? "0.01" : undefined}
                max={amount ? "999999999999.99" : undefined}
                step={amount ? "0.01" : undefined}
                maxLength={key === "invoice_number" ? 60 : 200}
                style={{ display: "block", marginTop: 4, width: "100%", minWidth: 0 }}
                required
                disabled={busy}
                value={values[key]}
                onChange={(e) => {
                  setValues({ ...values, [key]: e.target.value });
                  setReview(null);
                  setError("");
                }}
              />
            </label>
          );
        })}
      </div>
      {error && (
        <div role="alert" className="banner critical">
          {error}
        </div>
      )}
      {check && (
        <div role="status" className="banner">
          <strong>
            {check.number} · {check.buyer}
          </strong>
          <div>
            {t("Issued {date} · Due {due}", { date: check.issued, due: check.due })}
          </div>
          <div>
            {t("Total {total} · Still owed {owed}", { total: money(check.total), owed: money(check.pending) })}
          </div>
          <div>{t("Saving adds this bill to your books and updates reminder plans.")}</div>
        </div>
      )}
      <button style={{ justifySelf: "start" }} type="submit" disabled={busy}>
        {busy ? t("Working…") : check ? t("Save reviewed bill") : t("Check invoice")}
      </button>
    </form>
  );
}
