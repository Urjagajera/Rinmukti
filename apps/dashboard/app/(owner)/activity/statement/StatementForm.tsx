"use client";
import { useLabels } from "@/components/LabelsProvider";
import { rich } from "@/lib/rich";
import { useState, useTransition } from "react";
import { parseLooseAmount } from "../../../../../../packages/core/src/tableImport";
import { inrExact as inr } from "@/lib/format";
import { checkStatement, saveStatement, type StatementCheck, type StatementResult } from "./actions";

type Line = StatementCheck["lines"][number];
type Bill = StatementCheck["bills"][number];
/** What the person has typed for one deposit: bill numbers and amounts, before they are checked. */
type Draft = { on: boolean; parts: Array<{ bill: string; amount: string }> };

const rupees = (paise: number) => inr(paise / 100);
const typed = (paise: number) => (paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const dmy = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const count = (n: number) => `${n} ${n === 1 ? "payment" : "payments"}`;

export function StatementForm() {
  const { t, say } = useLabels();
  const [file, setFile] = useState<File | null>(null);
  const [check, setCheck] = useState<StatementCheck | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [done, setDone] = useState<StatementResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();

  const form = () => { const fd = new FormData(); fd.set("file", file!); return fd; };
  const read = async () => {
    const r = await checkStatement(form());
    if (!r.data) { setCheck(null); return setError(r.error ?? t("The file could not be read.")); }
    const byId = new Map(r.data.bills.map((b) => [b.id, b.number]));
    setCheck(r.data);
    setDrafts(Object.fromEntries(r.data.lines.filter((l) => l.state !== "done").map((l) => [l.key, {
      on: l.state === "sure",
      parts: l.allocations.length ? l.allocations.map((a) => ({ bill: byId.get(a.invoiceId) ?? "", amount: typed(a.paise) })) : [{ bill: "", amount: typed(l.paise) }],
    }])));
  };
  const run = (work: () => Promise<void>) => start(async () => {
    setError(null);
    try { await work(); } catch { setError(t("The connection was lost. Read the file again: payments already recorded are not counted twice.")); }
  });

  // Balances run down the page, so two deposits for one bill show what is left after the first.
  const bills = new Map((check?.bills ?? []).map((b) => [b.number, b]));
  const owed = new Map((check?.bills ?? []).map((b) => [b.id, b.owedPaise]));
  const rows = (check?.lines ?? []).filter((l) => l.state !== "done").map((line) => {
    const draft = drafts[line.key]!;
    let problem: string | null = null;
    const parts = draft.parts.map((p) => {
      const bill = bills.get(p.bill.trim().toUpperCase().replace(/[\s\-_/.]/g, ""));
      const paise = Math.round((parseLooseAmount(p.amount) ?? 0) * 100);
      const before = bill ? owed.get(bill.id)! : 0;
      if (!bill) problem ??= p.bill ? `There is no unpaid bill ${p.bill}.` : "Choose the bill this paid.";
      else if (paise <= 0) problem ??= "Enter an amount above zero.";
      else if (paise > before) problem ??= `Bill ${bill.number} has only ${rupees(before)} left to pay.`;
      if (bill && draft.on) owed.set(bill.id, before - paise);
      return { bill, paise, before };
    });
    const used = parts.reduce((n, p) => n + p.paise, 0);
    if (used > line.paise) problem ??= `The bills add up to ${rupees(used)}, more than this deposit.`;
    if (new Set(parts.map((p) => p.bill?.id)).size < parts.length) problem ??= "Choose each bill once.";
    if (new Set(parts.map((p) => p.bill?.buyerCode)).size > 1) problem ??= "One payment can only cover bills of the same buyer.";
    return { line, draft, parts, problem, spare: line.paise - used };
  });
  const chosen = rows.filter((r) => r.draft.on);
  const blocked = chosen.some((r) => r.problem);
  const already = (check?.lines ?? []).filter((l) => l.state === "done");
  const change = (key: string, d: Partial<Draft>) => setDrafts((all) => ({ ...all, [key]: { ...all[key]!, ...d } }));

  const save = () => run(async () => {
    const fd = form();
    fd.set("lines", JSON.stringify(chosen.map((r) => ({ key: r.line.key, allocations: r.parts.map((p) => ({ invoiceId: p.bill!.id, paise: p.paise })) }))));
    const r = await saveStatement(fd);
    if (!r.data) return setError(r.error ?? t("The payments could not be saved."));
    setDone(r.data);
    await read(); // fresh balances; what was saved moves to "already recorded"
    window.scrollTo({ top: 0 });
  });

  const section = (title: string, hint: string, list: typeof rows) => list.length > 0 && (
    <section className="deposits" aria-label={say(title)}>
      <h2>{say(title)} ({list.length})</h2>
      <p className="hint">{say(hint)}</p>
      <ul>{list.map((r) => <Deposit key={r.line.key} {...r} busy={busy} change={(d) => change(r.line.key, d)} />)}</ul>
    </section>
  );

  return (
    <div style={{ display: "grid", gap: 16, gridTemplateColumns: "minmax(0,1fr)" }}>
      {error && <div className="banner critical" role="alert" style={{ margin: 0 }}>{say(error)}</div>}
      {done && <div className={`banner ${done.failed.length ? "warning" : "good"}`} role="status" style={{ margin: 0 }}>
        {done.recorded ? t("{recorded} recorded, {paise}. Balances and reminders are up to date.", { recorded: say(count(done.recorded)), paise: rupees(done.paise) }) : t("Nothing new was recorded.")}
        {done.failed.length > 0 && <ul>{done.failed.map((f) => <li key={f.key}>{say(f.message)}</li>)}</ul>}
      </div>}
      <form className="card" style={{ display: "grid", gap: 12, maxWidth: 640 }} onSubmit={(e) => { e.preventDefault(); setDone(null); run(read); }}>
        <label>{t("Bank statement, Excel or CSV")}<input type="file" accept=".xlsx,.xlsm,.csv,.txt" required disabled={busy} style={{ display: "block", marginTop: 4, width: "100%" }}
            onChange={(e) => { setFile(e.target.files?.[0] ?? null); setCheck(null); setDone(null); setError(null); }} />
        </label>
        <button type="submit" disabled={busy || !file} style={{ justifySelf: "start" }}>{busy && !check ? t("Reading…") : t("Read the statement")}</button>
      </form>

      {check && <>
        <datalist id="open-bills">{check.bills.map((b) => <option key={b.id} value={b.number}>{t("{buyerName}, owes {owedPaise}", { buyerName: b.buyerName, owedPaise: rupees(b.owedPaise) })}</option>)}</datalist>
        {rows.length === 0 && <p>{already.length ? t("Every deposit in this file is already recorded.") : t("This file has no deposits.")}</p>}
        {section("Ready to confirm", "The bill number, or the buyer and the exact amount, match. Untick any that look wrong.", rows.filter((r) => r.line.state === "sure"))}
        {section("Please check", "Tick a deposit after you choose its bill. Leave the rest: money that is not from a buyer needs nothing.", rows.filter((r) => r.line.state === "check"))}
        {already.length > 0 && <details><summary>{t("Already recorded ({n})", { n: already.length })}</summary>
          <ul className="payments">{already.map((l) => <li key={l.key}><div className="payment-row"><span>{rupees(l.paise)} · {l.details}</span><span className="hint">{say(dmy(l.date))}</span></div></li>)}</ul>
        </details>}
        {check.problems.length > 0 && <details open><summary>{t(check.problems.length === 1 ? "{n} row left out, and why" : "{n} rows left out, and why", { n: check.problems.length })}</summary>
          <ul className="hint">{check.problems.slice(0, 50).map((p) => <li key={p.rowNumber}>{t("Row {rowNumber}: {reason}", { rowNumber: p.rowNumber, reason: say(p.reason) })}</li>)}</ul>
        </details>}
        {rows.length > 0 && <div className="confirm-bar">
          {blocked && <p role="status">{t("Fix the ticked deposits marked below their bill, or untick them.")}</p>}
          <button type="button" disabled={busy || !chosen.length || blocked} onClick={save}>
            {busy ? t("Saving…") : chosen.length ? t("Record {n}, {paise}", { n: say(count(chosen.length)), paise: rupees(chosen.reduce((n, r) => n + r.line.paise, 0)) }) : t("Tick the payments to record")}
          </button>
        </div>}
      </>}
    </div>
  );
}

function Deposit({ line, draft, parts, problem, spare, busy, change }: {
  line: Line; draft: Draft; parts: Array<{ bill?: Bill; paise: number; before: number }>; problem: string | null; spare: number; busy: boolean;
  change: (d: Partial<Draft>) => void;
}) {
  const { t, say } = useLabels();
  const set = (n: number, p: Partial<Draft["parts"][number]>) => change({ parts: draft.parts.map((x, k) => (k === n ? { ...x, ...p } : x)) });
  return (
    <li className="card">
      <label className="tick deposit-head">
        <input type="checkbox" checked={draft.on} disabled={busy} onChange={(e) => change({ on: e.target.checked })} />
        <span>{rich(t("{link} on {date}"), { link: <b>{rupees(line.paise)}</b>, date: say(dmy(line.date)) })}<span className="hint bank-text">{line.details || t("No description")}{line.reference && ` · ${line.reference}`}</span></span>
      </label>
      <p className="why">{say(line.reason)}</p>
      {draft.parts.map((p, n) => {
        const { bill, paise, before } = parts[n]!;
        return <div key={n} className="part">
          <label>{t("Bill")}<input list="open-bills" value={p.bill} disabled={busy} autoComplete="off" placeholder={t("Bill number or buyer")} onChange={(e) => set(n, { bill: e.target.value })} /></label>
          <label>{t("Amount (₹)")}<input inputMode="decimal" value={p.amount} disabled={busy} autoComplete="off" maxLength={40} onChange={(e) => set(n, { amount: e.target.value })} /></label>
          {draft.parts.length > 1 && <button type="button" className="ghost" disabled={busy} aria-label={t("Remove bill {n}", { n: p.bill || n + 1 })} onClick={() => change({ parts: draft.parts.filter((_, k) => k !== n) })}>{t("Remove")}</button>}
          {bill && paise > 0 && paise <= before && <p className="hint">{t("{buyerName}: owes {before}, {this}", { buyerName: bill.buyerName, before: rupees(before), this: before === paise ? t("settled after this") : t("{paise} left after this", { paise: rupees(before - paise) }) })}</p>}
        </div>;
      })}
      <button type="button" className="link" disabled={busy} onClick={() => change({ parts: [...draft.parts, { bill: "", amount: spare > 0 ? typed(spare) : "" }] })}>{t("Add another bill")}</button>
      {draft.on && problem && <p className="problem" role="alert">{say(problem)}</p>}
      {draft.on && !problem && spare > 0 && <p className="hint">{t("{spare} will be kept on the payment as not used on any bill.", { spare: rupees(spare) })}</p>}
    </li>
  );
}
