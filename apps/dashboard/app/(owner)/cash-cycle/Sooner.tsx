"use client";
import { useState } from "react";
import { useLabels } from "@/components/LabelsProvider";
import { Rolling } from "@/components/threads/Rolling";
import { inr } from "@/lib/format";
import { EXAMPLE, estimateLines } from "@/lib/impact";
import { parseCreditAmount } from "../../../../../packages/core/src/credit";
import { paidSooner } from "../../../../../packages/core/src/paidSooner";
import css from "./sooner.module.css";

/** An empty box is "not given"; anything else must be a plain number. */
const number = (s: string) => (s.trim() === "" ? null : /^\d{1,4}(\.\d{1,2})?$/.test(s.trim()) ? Number(s) : NaN);

/** M76: what being paid some days sooner would mean in rupees, with the owner's own numbers. Nothing is saved. */
export function Sooner({ sales, days, basis, measured }: { sales: number; days: number; basis: number; measured: string[] }) {
  const { t } = useLabels();
  const [mine, setMine] = useState({ sales: sales ? sales.toLocaleString("en-IN") : "", days: days ? String(days) : "", sooner: 10, rate: "", cost: "", before: "", after: "" });
  const [sample, setSample] = useState(EXAMPLE);
  const [example, setExample] = useState(false);
  const [v, set] = example ? [sample, setSample] : [mine, setMine]; // trying the example keeps what the owner typed
  const [copied, setCopied] = useState("");
  const show = (on: boolean) => { setSample(EXAMPLE); setExample(on); setCopied(""); };
  const change = (key: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => { set({ ...v, [key]: key === "sooner" ? Number(e.target.value) : e.target.value }); setCopied(""); };
  const now = number(v.days) ?? NaN;
  const sooner = Math.min(v.sooner, now || 0);
  const cost = v.cost.trim() === "" ? null : parseCreditAmount(v.cost) ?? NaN;
  const r = paidSooner({ sales: parseCreditAmount(v.sales) ?? NaN, days: now, sooner, rate: number(v.rate), cost });
  const wrong = "wrong" in r ? r.wrong : null;
  const [before, after] = [number(v.before), number(v.after)];
  const hours = before !== null && after !== null && before >= after ? before - after : null;
  const money = (paise: number) => inr(Math.round(paise / 100));
  // An example never travels with this business's own figures.
  const summary = "wrong" in r ? null : [...(example ? [] : [...measured, ""]), ...estimateLines({ ...v, sooner }, r, example, t)].join("\n");
  const copy = () => navigator.clipboard.writeText(summary!).then(() => setCopied(t("Copied.")), () => setCopied(t("Could not copy. Select the text and copy it.")));
  const field = (key: "sales" | "days" | "rate" | "cost" | "before" | "after", label: string) =>
    <label>{label}<input inputMode="decimal" maxLength={20} value={v[key]} onChange={change(key)} aria-invalid={wrong === key || undefined} /></label>;

  return <section className={`card ${css.box}`} aria-labelledby="sooner">
    <h2 id="sooner">{t("What would being paid sooner be worth?")}</h2>
    {!example && <p className="hint">{t("A sum with your own numbers, not a result. What really happened is above.")}</p>}
    {example && <p className="banner warning">{t("Example numbers, not a real business.")}</p>}
    <div><button type="button" className="ghost" onClick={() => show(!example)}>{example ? t("Back to my numbers") : t("See an example")}</button></div>
    <div className={css.fields}>
      {field("sales", t("Sales on credit in a year (₹)"))}
      {field("days", t("Days to collect now"))}
    </div>
    {sales > 0 && !example && <p className="hint">{t("Filled in from your books: the bills of the last {n} days, stretched to a year. Change them if a year looks different.", { n: basis })}</p>}
    <label className={css.slide}>{t("Days sooner: {n}", { n: sooner })}
      <input type="range" min={0} max={now > 0 ? Math.floor(now) : 0} value={sooner} onChange={change("sooner")} /></label>
    {"wrong" in r
      ? <p role="alert">{t(wrong === "sales" ? "Enter a year of credit sales, such as 1,00,00,000." : wrong === "rate" ? "Enter an interest rate from 0 to 100." : wrong === "cost" ? "Enter the cost for a month, such as 999." : "Enter how many days it takes to be paid, up to 730.")}</p>
      : <div className={css.result} aria-live="polite">
        <p className={css.big}><Rolling value={Math.round(r.released / 100)} /></p>
        <p>{t("of your own money would be in your bank instead of with your buyers. Once, not every year. It is not profit.")}</p>
        {r.interest !== null && <p>{t("If all of it replaces a loan at {rate}%, you pay about {amount} less interest a year.", { rate: v.rate.trim(), amount: money(r.interest) })} {r.cost === null && t("This is before the cost of the product.")}</p>}
        {r.cost !== null && <p>{t("The product costs {amount} a year.", { amount: money(r.cost) })} {r.left === null ? t("Add your loan’s interest rate to compare the two.")
          : r.left >= 0 ? t("That leaves {amount} a year.", { amount: money(r.left) }) : t("That is {amount} more than the interest saved.", { amount: money(-r.left) })}</p>}
        {hours !== null && <p>{t("{n} fewer hours a month spent chasing payments. They are not turned into rupees here.", { n: hours })}</p>}
      </div>}
    <details>
      <summary>{t("Add interest, cost and time")}</summary>
      <div className={css.fields}>
        {field("rate", t("Yearly interest on your loan or overdraft (%)"))}
        {field("cost", t("Cost of the product a month (₹)"))}
        {field("before", t("Hours a month spent chasing now"))}
        {field("after", t("Hours a month you expect"))}
      </div>
    </details>
    {summary !== null && <details>
      <summary>{t("Share a summary")}</summary>
      <p className="hint">{t("It leaves out your business name, buyers and bills. It does show the sales and loan rate above, so share it only with people who may see them.")}</p>
      <pre className={css.summary} tabIndex={0}>{summary}</pre>
      <div className="quick"><button type="button" onClick={copy}>{t("Copy")}</button><span role="status">{copied}</span></div>
    </details>}
  </section>;
}
