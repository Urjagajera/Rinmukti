"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { LANG_LABEL, type ImportCheck, type ImportChoice, type ImportResult } from "@/lib/ownerTypes";
import { LOCALE, localize, translator, type Lang } from "@/lib/i18n";
import { ScanReview } from "./ScanReview";
import type { ScanDraft } from "../../../../../packages/core/src/scan";
import { checkFile, importFile, scanFile } from "./actions";

const inr = (value: number) => value.toLocaleString("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: Number.isInteger(value) ? 0 : 2 });
const dmy = (iso: string, lang: Lang) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(LOCALE[lang], { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function Problems({ list, lang }: { list: Array<{ rowNumber: number; reason: string }>; lang: Lang }) {
  const t = translator(lang);
  if (!list.length) return null;
  return (
    <details open={list.length <= 5}>
      <summary>{list.length === 1 ? t("1 row left out, and why") : t("{n} rows left out, and why", { n: list.length })}</summary>
      <ul className="hint" style={{ margin: "6px 0 0", paddingLeft: 18 }}>
        {list.slice(0, 50).map((x, i) => (
          <li key={i}>{t("Row {n}: {reason}", { n: x.rowNumber, reason: localize(x.reason, lang) })}</li>
        ))}
      </ul>
      {list.length > 50 && <p className="hint">{t("and {n} more", { n: list.length - 50 })}</p>}
      <p style={{ margin: "6px 0 0" }}><a href="/help#import" target="_blank" rel="noreferrer">{t("How to fix these rows (opens a new tab)")}</a></p>
    </details>
  );
}

export function UploadForm({ lang }: { lang: Lang }) {
  const t = translator(lang);
  const say = (text: string) => localize(text, lang);
  const [scan, setScan] = useState<ScanDraft | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [check, setCheck] = useState<ImportCheck | null>(null);
  const [choice, setChoice] = useState<ImportChoice | null>(null);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<ImportResult | null>(null);
  const [busy, start] = useTransition();

  const form = (c: ImportChoice | { sheet: string } | null) => {
    const fd = new FormData();
    if (file) fd.set("file", file);
    if (c) fd.set("choice", JSON.stringify(c));
    return fd;
  };
  const look = (c: ImportChoice | { sheet: string } | null) =>
    start(async () => {
      setError(null);
      try {
        if (file && /\.(pdf|png|jpe?g)$/i.test(file.name)) {
          const draft = await scanFile(form(null));
          if (!draft.data) return setError(draft.error ?? say("Scan failed."));
          setScan(draft.data);
          return;
        }
        const r = await checkFile(form(c));
        if (!r.data) return setError(r.error ?? say("The file could not be read."));
        setCheck(r.data);
        setChoice({ sheet: r.data.sheet, mapping: r.data.mapping, options: r.data.options });
        setStale(false);
      } catch {
        setError(say("The file could not be sent. Check your connection and try again."));
      }
    });
  const save = () =>
    start(async () => {
      setError(null);
      try {
        const r = await importFile(form(choice));
        if (!r.data) return setError(r.error ?? say("The file could not be saved."));
        setDone(r.data);
        setCheck(null);
      } catch {
        setError(say("The connection was lost. Upload the file again: bills already saved are not counted twice."));
      }
    });
  const change = (c: ImportChoice) => { setChoice(c); setStale(true); };

  const p = check?.preview;
  return (
    <div style={{ display: "grid", gap: 16, gridTemplateColumns: "minmax(0,1fr)" }}>
      {error && <div className="banner critical" role="alert" style={{ margin: 0 }}>{error} <a href="/help#import" target="_blank" rel="noreferrer">{t("Help with files (opens a new tab)")}</a></div>}
      {done && (
        <div className={`banner ${done.rejected.length ? "warning" : "good"}`} role="status" style={{ margin: 0 }}>
          {t("Saved: {added} added, {updated} updated, {same} left as they were, {out} left out. Risk and reminders are up to date.",
            { added: done.invoicesCreated, updated: done.invoicesUpdated, same: done.skipped.length, out: done.rejected.length })}{" "}
          <Link href="/receivables">{t("See your bills")}</Link>
          {done.buyerChanges > 0 && <p>{t("Some buyer details differ from what you have saved. Nothing was replaced.")} <Link href="/buyers">{t("Review {n}", { n: done.buyerChanges })}</Link></p>}
          <Problems lang={lang} list={[...done.rejected, ...done.skipped.filter((s) => !s.reason.startsWith("invoice already"))]} />
        </div>
      )}

      <form className="card" style={{ display: "grid", gap: 12, maxWidth: 640, minWidth: 0 }} onSubmit={(e) => { e.preventDefault(); look(null); }}>
        <label>
          {t("Excel, CSV, PDF or photo")}
          <input
            type="file"
            accept=".xlsx,.xlsm,.csv,.txt,.pdf,.png,.jpg,.jpeg"
            disabled={busy}
            required
            style={{ display: "block", marginTop: 4, width: "100%" }}
            onChange={(e) => { setScan(null); setFile(e.target.files?.[0] ?? null); setCheck(null); setChoice(null); setDone(null); setError(null); }}
          />
        </label>
        <button type="submit" disabled={busy || !file || !!scan} style={{ justifySelf: "start" }}>
          {busy && !check ? t("Reading…") : t("Read the file")}
        </button>
        {scan ? (
          <button type="button" className="ghost" style={{ justifySelf: "start" }} onClick={() => setScan(null)}>
            {t("Close scan")}
          </button>
        ) : <p className="hint" style={{ margin: 0 }}>{t("Nothing is saved until you check it on the next step.")}</p>}
      </form>

      {scan && <ScanReview lang={lang} draft={scan} />}

      {check && choice && (
        <>
          <div className="card" style={{ display: "grid", gap: 12 }}>
            <h2>{t("1. Is each column right?")}</h2>
            <p className="hint" style={{ margin: 0 }}>
              {t(check.remembered ? "Same columns as a file you uploaded before, so your choices are filled in." : "We matched these from the names in your file. Change any that are wrong; we remember them for next time.")}
            </p>
            {check.sheets.length > 1 && (
              <label>
                {t("Sheet")}
                <select value={choice.sheet} disabled={busy} onChange={(e) => look({ sheet: e.target.value })} style={{ display: "block", marginTop: 4 }}>
                  {check.sheets.map((s) => <option key={s}>{s}</option>)}
                </select>
              </label>
            )}
            {[true, false].map((main) => {
              const fields = (
                <div key="f" style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))" }}>
                  {check.fields.filter((f) => f.main === main).map((f) => (
                    <label key={f.key}>
                      {say(f.label)}
                      <select
                        value={choice.mapping[f.key] ?? ""}
                        disabled={busy}
                        style={{ display: "block", marginTop: 4, width: "100%" }}
                        onChange={(e) => {
                          const mapping = { ...choice.mapping };
                          if (e.target.value === "") delete mapping[f.key];
                          else mapping[f.key] = Number(e.target.value);
                          change({ ...choice, mapping });
                        }}
                      >
                        <option value="">{t("Not in this file")}</option>
                        {check.columns.map((c) => (
                          <option key={c.index} value={c.index}>{c.name}{c.sample ? ` (${c.sample})` : ""}</option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              );
              return main ? fields : <details key="more"><summary>{t("More columns (contact person, GSTIN, email, agreed date)")}</summary><div style={{ marginTop: 10 }}>{fields}</div></details>;
            })}
            <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
              <label>
                {t("Bills without a due date: days of credit you give")}
                <input
                  type="number" min={0} max={365} disabled={busy}
                  value={choice.options.creditDays ?? ""}
                  placeholder={t("e.g. 30")}
                  style={{ display: "block", marginTop: 4, width: 120 }}
                  onChange={(e) => change({ ...choice, options: { ...choice.options, creditDays: e.target.value === "" ? null : Number(e.target.value) } })}
                />
              </label>
              <label>
                {t("Message language for new buyers")}
                <select
                  value={choice.options.language ?? "en"} disabled={busy} style={{ display: "block", marginTop: 4 }}
                  onChange={(e) => change({ ...choice, options: { ...choice.options, language: e.target.value } })}
                >
                  {Object.entries(LANG_LABEL).map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}
                </select>
              </label>
            </div>
            {check.missing.length > 0 && !stale && (
              <div role="status" className="banner warning" style={{ margin: 0 }}>{say(`Still needed: ${check.missing.map(say).join(", ")}.`)}</div>
            )}
            {(stale || check.missing.length > 0) && (
              <button type="button" disabled={busy || !stale} style={{ justifySelf: "start" }} onClick={() => look(choice)}>
                {busy ? t("Checking…") : t("Check again")}
              </button>
            )}
          </div>

          {p && !stale && (
            <div className="card" style={{ display: "grid", gap: 12 }}>
              <h2>{t("2. Does this match your books?")}</h2>
              <p style={{ margin: 0 }}>
                <b>{t(p.ready === 1 ? "1 bill, {amount} still to collect." : "{n} bills, {amount} still to collect.", { n: p.ready, amount: inr(p.pendingTotal) })}</b>{" "}
                {t("{new} new, {known} already here and updated.", { new: p.newBills, known: p.knownBills })}{" "}
                {p.alreadyPaid > 0 && `${t("{n} already closed and left as they are.", { n: p.alreadyPaid })} `}
                {p.newBuyers > 0 && t(p.newBuyers === 1 ? "1 new buyer added." : "{n} new buyers added.", { n: p.newBuyers })}
              </p>
              {check.mayHideCredits && (
                <div className="banner warning" style={{ margin: 0 }}>
                  {t("This file marks some amounts as Cr only by cell style, which we cannot read. An advance from a buyer could be counted as money they owe. Compare the total with your books before saving.")}
                </div>
              )}
              {p.sample.length > 0 && (
                <div className="scroll-x">
                  <table>
                    <thead><tr><th>{t("Bill")}</th><th>{t("Buyer")}</th><th>{t("Bill date")}</th><th>{t("Due")}</th><th className="num">{t("To collect")}</th></tr></thead>
                    <tbody>
                      {p.sample.map((s) => (
                        <tr key={s.invoiceNumber}>
                          <td>{s.invoiceNumber}</td><td>{s.buyerName}</td>
                          <td style={{ whiteSpace: "nowrap" }}>{dmy(s.invoiceDate, lang)}</td><td style={{ whiteSpace: "nowrap" }}>{dmy(s.dueDate, lang)}</td>
                          <td className="num">{inr(s.pending)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="hint">{t("First {n} of {total}. Check that the day and month are the right way round.", { n: p.sample.length, total: p.ready })}</p>
                </div>
              )}
              {p.buyersWithoutPhone.length > 0 && (
                <p style={{ margin: 0 }}>
                  {t(p.buyersWithoutPhone.length === 1 ? "No phone number for {names}. Their bills are saved, and reminders start once you add a number under Buyers." : "No phone number for {n} buyers: {names}. Their bills are saved, and reminders start once you add a number under Buyers.",
                    { n: p.buyersWithoutPhone.length, names: p.buyersWithoutPhone.slice(0, 5).join(", ") + (p.buyersWithoutPhone.length > 5 ? "…" : "") })}
                  {check.badPhones > 0 && ` ${t(check.badPhones === 1 ? "1 number in the file was not 10 digits." : "{n} numbers in the file were not 10 digits.", { n: check.badPhones })}`}
                </p>
              )}
              {p.openNotInFile.count > 0 && (
                <p className="hint" style={{ margin: 0 }}>
                  {t(p.openNotInFile.count === 1 ? "1 bill ({amount}) already here is not in this file and will stay open. If it was paid outside Rinmukti, upload a list with the paid date so the buyer is not reminded." : "{n} bills ({amount}) already here are not in this file and will stay open. If they were paid outside Rinmukti, upload a list with the paid date so those buyers are not reminded.", { n: p.openNotInFile.count, amount: inr(p.openNotInFile.amount) })}
                </p>
              )}
              <Problems lang={lang} list={p.rejected} />
              <button type="button" disabled={busy || p.ready + p.alreadyPaid === 0} style={{ justifySelf: "start" }} onClick={save}>
                {busy ? t("Saving…") : t(p.ready === 1 ? "Save 1 bill" : "Save {n} bills", { n: p.ready })}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
