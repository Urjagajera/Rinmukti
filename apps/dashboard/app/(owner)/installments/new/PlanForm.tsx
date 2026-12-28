"use client";
import { useActionState, useState } from "react";
import { useLabels } from "@/components/LabelsProvider";
import css from "../installments.module.css";
import { money } from "../Timeline";

const GAPS = { week: 7, fortnight: 14, month: 0 } as const;
type Gap = keyof typeof GAPS;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const plus = (date: string, days: number) => iso(new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000));
/** The same day of a later month, or its last day when that month is shorter. */
function months(date: string, n: number) {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return iso(new Date(Date.UTC(y, m - 1 + n, Math.min(d, new Date(Date.UTC(y, m + n, 0)).getUTCDate()))));
}
const datesFrom = (first: string, gap: Gap, n: number) => Array.from({ length: n }, (_, k) => (gap === "month" ? months(first, k) : plus(first, k * GAPS[gap])));
/** Whole rupees where possible. The last payment takes the rest. */
function equal(total: number, n: number) {
  const share = Math.floor(total / n / 100) * 100 || Math.floor(total / n);
  return Array.from({ length: n }, (_, k) => String((k === n - 1 ? total - share * (n - 1) : share) / 100));
}
const paise = (text: string) => { const v = text.replace(/[₹,\s]/g, ""); return /^\d{1,12}(\.\d{1,2})?$/.test(v) ? Math.round(Number(v) * 100) : NaN; };

export function PlanForm({ invoice, total, today, save }: { invoice: number; total: number; today: string; save: (s: { error?: string }, f: FormData) => Promise<{ error?: string }> }) {
  const { t, say } = useLabels();
  const [state, action, busy] = useActionState(save, {});
  const [first, setFirst] = useState(plus(today, 7));
  const [gap, setGap] = useState<Gap>("month");
  const [dates, setDates] = useState(() => datesFrom(first, gap, 3));
  const [amounts, setAmounts] = useState(() => equal(total, 3));
  const [agreed, setAgreed] = useState(false);
  const redate = (f: string, g: Gap, n = dates.length) => { setFirst(f); setGap(g); if (f) setDates(datesFrom(f, g, n)); };
  const put = (set: typeof setDates, k: number, v: string) => set((all) => all.map((x, i) => (i === k ? v : x)));
  const left = total - amounts.reduce((n, a) => n + paise(a), 0);
  const [min, max] = [plus(today, 1), plus(today, 365)];
  const ordered = dates.every((d, k) => d >= min && d <= max && (k === 0 || d > dates[k - 1]!));
  const problem = Number.isNaN(left) || amounts.some((a) => paise(a) < 100) ? t("Enter each amount in rupees, at least ₹1.")
    : left > 0 ? t("{amount} still to split.", { amount: money(left) }) : left < 0 ? t("{amount} too much.", { amount: money(-left) })
    : !ordered ? t("Dates must go forward, from tomorrow to one year from now.") : null;
  return <form action={action} className={`card ${css.form}`}>
    <input type="hidden" name="invoice" value={invoice}/>
    {state.error && <div role="alert" className="banner critical">{say(state.error)}</div>}
    <div className={css.trio}>
      <label>{t("Number of payments")}<select value={dates.length} onChange={(e) => { const n = Number(e.target.value); redate(first, gap, n); setAmounts(equal(total, n)); }}>
        {Array.from({ length: 11 }, (_, k) => <option key={k} value={k + 2}>{k + 2}</option>)}</select></label>
      <label>{t("First payment on")}<input type="date" value={first} min={min} max={max} required onChange={(e) => redate(e.target.value, gap)}/></label>
      <label>{t("Then every")}<select value={gap} onChange={(e) => redate(first, e.target.value as Gap)}>
        <option value="week">{t("Week")}</option><option value="fortnight">{t("Two weeks")}</option><option value="month">{t("Month")}</option></select></label>
    </div>
    <fieldset><legend>{t("Dates and amounts")}</legend>
      {dates.map((d, k) => <div className={css.row} key={k}><span aria-hidden>{k + 1}</span>
        <label>{t("Date {n}", { n: k + 1 })}<input type="date" name="date" required min={min} max={max} value={d} onChange={(e) => put(setDates, k, e.target.value)}/></label>
        <label>{t("Amount {n} (₹)", { n: k + 1 })}<input name="amount" required inputMode="decimal" maxLength={20} value={amounts[k]} onChange={(e) => put(setAmounts, k, e.target.value)}/></label></div>)}
      <p role="status" className={problem ? "banner warning" : "hint"} style={{ margin: 0 }}>{problem ?? t("Adds up to the full {amount}.", { amount: money(total) })}</p>
    </fieldset>
    <label className={css.tick}><input type="checkbox" name="agreed" checked={agreed} onChange={(e) => setAgreed(e.target.checked)}/>
      <span><strong>{t("I already agreed these dates with the buyer")}</strong><br/><span className="hint">{agreed ? t("The plan starts now. Reminders pause until a payment is missed.") : t("The buyer must accept on their payment page before the plan starts. Nothing is sent now.")}</span></span></label>
    <div><button type="submit" disabled={busy || problem !== null}>{busy ? t("Working…") : agreed ? t("Start this plan") : t("Offer this plan")}</button></div>
  </form>;
}
