"use client";
import { useLabels } from "@/components/LabelsProvider";
import { useEffect, useRef, useState, useTransition } from "react";
import { INDUSTRIES, type Industry, type ProposedRule, type SetupAnswers } from "../../../../../packages/core/src/setup";
import { WEEKDAYS } from "@/components/owner";

type Result = { rules?: ProposedRule[]; error?: string };
interface Props {
  start: SetupAnswers;
  business: { udyam: boolean; size: string; isTrader: boolean };
  approved: boolean;
  preview: (a: SetupAnswers) => Promise<Result>;
  approve: (a: SetupAnswers) => Promise<Result>;
}

/** An empty field is a skipped question, so it is left out and changes nothing. */
function read(form: HTMLFormElement): SetupAnswers {
  const fd = new FormData(form);
  const text = (k: string) => String(fd.get(k) ?? "").trim();
  const whole = (k: string) => (text(k) === "" ? undefined : Number(text(k).replace(/[,\s₹]/g, "")));
  const days = fd.getAll("day").map(Number);
  const answers = {
    industry: text("industry") || undefined, activity: text("activity") || undefined, size: text("size") || undefined,
    udyamNumber: text("udyamNumber") || undefined, creditDays: whole("creditDays"), typicalBill: whole("typicalBill"),
    writtenTerms: text("writtenTerms") === "" ? undefined : text("writtenTerms") === "yes",
    hours: text("start") && text("end") ? { start: text("start"), end: text("end") } : undefined,
    workingDays: days.length ? days : undefined, language: text("language") || undefined, books: text("books") || undefined, followUp: text("followUp") || undefined,
  };
  return Object.fromEntries(Object.entries(answers).filter(([, v]) => v !== undefined)) as SetupAnswers;
}

export function SetupForm({ start, business, approved, preview, approve }: Props) {
  const { t, say } = useLabels();
  const review = useRef<HTMLHeadingElement>(null);
  const [answers, setAnswers] = useState<SetupAnswers | null>(null);
  const [rules, setRules] = useState<ProposedRule[] | null>(null);
  const [error, setError] = useState("");
  const [suggested, setSuggested] = useState<number | null>(start.industry ? INDUSTRIES[start.industry].creditDays : null);
  const [busy, run] = useTransition();
  // The form gives way to the rules, so the reader is taken there.
  useEffect(() => { if (rules) review.current?.focus(); }, [rules]);

  const send = (action: Props["preview"], given: SetupAnswers, done: (r: Result) => void) => run(async () => {
    setError("");
    try {
      const r = await action(given);
      if (r.error) setError(r.error);
      else done(r);
    } catch {
      setError(t("The connection was lost. Nothing was saved. Try again."));
    }
  });
  const select = (name: keyof SetupAnswers, label: string, options: Array<[string, string]>, value?: string, onChange?: (v: string) => void) =>
    <label>{say(label)}<select name={name} defaultValue={value ?? ""} onChange={(e) => onChange?.(e.target.value)}>
      <option value="">{t("Skip")}</option>{options.map(([v, l]) => <option key={v} value={v}>{say(l)}</option>)}
    </select></label>;

  return <>
    {error && <div role="alert" className="banner critical">{say(error)}</div>}
    <form hidden={rules !== null} className="setup" onSubmit={(e) => {
      e.preventDefault();
      const given = read(e.currentTarget);
      send(preview, given, (r) => { setAnswers(given); setRules(r.rules!); });
    }}>
      <fieldset className="card"><legend>{t("Your business")}</legend>
        {select("industry", "What kind of business is it?", Object.entries(INDUSTRIES).map(([k, v]) => [k, v.label]), start.industry,
          (v) => setSuggested(v ? INDUSTRIES[v as Industry].creditDays : null))}
        {select("activity", "What do you mainly do?", [["MAKE", "Make goods"], ["TRADE", "Buy and resell goods"], ["SERVICE", "Provide a service"]], start.activity ?? (business.isTrader ? "TRADE" : undefined))}
        {select("size", "Business size", [["MICRO", "Micro"], ["SMALL", "Small"], ["MEDIUM", "Medium"]], start.size ?? business.size)}
        {business.udyam ? <p className="hint">{t("Your Udyam number is saved.")}</p> : <label>{t("Udyam number")}<input name="udyamNumber" maxLength={19} placeholder="UDYAM-GJ-01-1234567" pattern="[Uu][Dd][Yy][Aa][Mm]-[A-Za-z]{2}-[0-9]{2}-[0-9]{7}" title="UDYAM-GJ-01-1234567" autoComplete="off" /></label>}
      </fieldset>
      <fieldset className="card"><legend>{t("How you sell on credit")}</legend>
        <label>{t("Days buyers get to pay")}<input name="creditDays" type="number" min={0} max={180} defaultValue={start.creditDays} placeholder={suggested === null ? "" : t("{suggested}, to start with", { suggested })} /></label>
        {suggested !== null && <p className="hint">{t("{suggested} days is only a starting point for your kind of business. Enter what you really agree with buyers.", { suggested })}</p>}
        {select("writtenTerms", "Is that date agreed in writing, such as on the order?", [["yes", "Yes"], ["no", "No"]], start.writtenTerms === undefined ? undefined : start.writtenTerms ? "yes" : "no")}
        <label>{t("A typical bill (₹)")}<input name="typicalBill" inputMode="numeric" maxLength={20} pattern="[0-9,\s₹]+" title={t("A whole amount in rupees")} defaultValue={start.typicalBill?.toLocaleString("en-IN")} placeholder="50,000" /></label>
        {select("books", "Where are your bills now?", [["TALLY", "Tally"], ["ZOHO", "Zoho Books"], ["EXCEL", "Excel"], ["PAPER", "On paper"]], start.books)}
      </fieldset>
      <fieldset className="card"><legend>{t("Contacting buyers")}</legend>
        <div className="pair"><label>{t("From")}<input type="time" name="start" defaultValue={start.hours?.start} /></label><label>{t("Until")}<input type="time" name="end" defaultValue={start.hours?.end} /></label></div>
        <div role="group" aria-label={t("Working days")} className="days">{WEEKDAYS.map((name, d) => <label key={name}><input type="checkbox" name="day" value={d} defaultChecked={start.workingDays?.includes(d)} />{say(name)}</label>)}</div>
        {select("language", "Language for new buyers", [["en", "English"], ["hi", "Hindi"], ["gu", "Gujarati"]], start.language)}
        {select("followUp", "Who calls buyers about late bills?", [["ME", "I do"], ["TEAM", "Someone in my team"]], start.followUp)}
      </fieldset>
      <button type="submit" disabled={busy}>{busy ? t("Working…") : t("See my rules")}</button>
    </form>

    {rules && answers && <section className="card" aria-live="polite">
      <h2 ref={review} tabIndex={-1}>{t("Your rules")}</h2>
      <p className="hint">{t("Nothing is saved yet. Anything you skipped keeps its usual setting.")}</p>
      <dl className="rules">{rules.map((r) => <div key={r.title}><dt>{say(r.title)}</dt><dd><strong>{say(r.value)}</strong><span>{say(r.why)}</span></dd></div>)}</dl>
      <p>{approved ? t("Your open bills will follow these rules at once.") : t("Reminders for bills that are due can go out after you approve, within your contact hours.")}</p>
      <div className="quick">
        <button type="button" disabled={busy} onClick={() => send(approve, answers, () => window.location.assign("/?setup=done"))}>{busy ? t("Saving…") : t("Approve these rules")}</button>
        <button type="button" className="ghost" disabled={busy} onClick={() => setRules(null)}>{t("Change my answers")}</button>
      </div>
    </section>}
  </>;
}
