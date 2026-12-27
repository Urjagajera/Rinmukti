"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { money } from "@/components/CashCells";
import { Status } from "@/components/charts";
import { useLabels } from "@/components/LabelsProvider";
import { day } from "@/components/owner";
import { addDays } from "../../../../../packages/core/src/common";
import { askBuyer, decideCash, rankCalls, type CashWindow, type DecidedCash } from "../../../../../packages/core/src/cashScenario";
import { parseCreditAmount } from "../../../../../packages/core/src/credit";
import css from "./decide.module.css";

const SHOWN = 6;

/** M80: which call changes the first shortage? Every buyer alone, then the owner's own choice against the forecast. Saves and sends nothing. */
export default function Decide({ data }: { data: CashWindow }) {
  const { lang, t } = useLabels();
  const now = useMemo(() => decideCash(data, []), [data]);
  const calls = useMemo(() => rankCalls(data), [data]);
  /** What the owner assumes each ticked buyer pays, as typed. */
  const [plan, setPlan] = useState<Record<string, { amount: string; on: string }>>({});
  const [all, setAll] = useState(false);
  if (!now.shortOn || !calls.length) return null;

  const on = (iso: string) => day(iso, lang), tomorrow = addDays(data.today, 1), keep = data.keepAtLeast * 100;
  const effect = (r: DecidedCash) => !r.shortOn ? <Status level="good">{t("No shortage left")}</Status>
    : r.shortOn > now.shortOn! ? <Status level="warning">{t("Next short on {date}", { date: on(r.shortOn) })}</Status>
    : <Status level="critical">{t("Still {amount} short on {date}", { amount: money(Math.round(keep - r.days.find((d) => d.date === r.shortOn)!.balance * 100)), date: on(r.shortOn) })}</Status>;

  const asked = calls.filter((c) => plan[c.code]).map((c) => {
    const p = plan[c.code]!, paise = parseCreditAmount(p.amount);
    return { ...c, paise: paise ?? 0, asks: paise && paise <= c.paise && p.on >= tomorrow ? askBuyer(data, c.code, paise, p.on) : null };
  });
  const wrong = asked.some((a) => !a.asks);
  const total = (list: typeof asked) => decideCash(data, list.flatMap((a) => a.asks ?? []));
  const biggest = [...asked].sort((a, b) => b.paise - a.paise)[0];
  const cases: Array<[string, DecidedCash]> = asked.length && !wrong ? [
    [t("As forecast now"), now], [t("With these payments"), total(asked)],
    ...(asked.length > 1 ? [[t("If {name} does not pay", { name: biggest!.buyer }), total(asked.filter((a) => a !== biggest))] as [string, DecidedCash]] : []),
  ] : [];
  const rows: Array<[string, (r: DecidedCash) => string]> = [
    [t("First short day"), (r) => (r.shortOn ? on(r.shortOn) : t("None"))],
    [t("Most that is missing"), (r) => money(r.gap)],
    [t("Money coming in"), (r) => money(r.received)],
    [t("Balance on {date}", { date: on(data.until) }), (r) => money(r.end)],
    [t("Still owed to you then"), (r) => money(r.outstanding)],
  ];

  return <section className={`card ${css.box}`} aria-labelledby="who">
    <div><h2 id="who">{t("Which call helps most?")}</h2>
      <p className="sub">{t("You run short on {date}. Each line shows what changes if only that buyer pays by {by}. Tick the ones you plan to ask.", { date: on(now.shortOn), by: on(calls[0]!.on) })}</p></div>
    <ul className={css.calls}>{calls.slice(0, all ? undefined : SHOWN).map((c) => {
      const p = plan[c.code], a = asked.find((x) => x.code === c.code);
      const set = (change: Partial<{ amount: string; on: string }>) => setPlan({ ...plan, [c.code]: { ...p!, ...change } });
      return <li key={c.code}>
        <label className={css.who}>
          <input type="checkbox" checked={!!p} onChange={() => { const { [c.code]: had, ...rest } = plan; setPlan(had ? rest : { ...rest, [c.code]: { amount: (c.paise / 100).toLocaleString("en-IN"), on: c.on } }); }}/>
          <span><b>{c.buyer}</b><small>{money(c.paise)}, {c.bills === 1 ? t("1 bill") : t("{n} bills", { n: c.bills })}</small></span>
        </label>
        {effect(c.result)}
        {p && <div className={css.ask}>
          <label>{t("They pay (₹)")}<input inputMode="decimal" maxLength={20} value={p.amount} aria-invalid={!a?.asks} onChange={(e) => set({ amount: e.target.value })}/></label>
          <label>{t("On")}<input type="date" min={tomorrow} value={p.on} aria-invalid={!a?.asks} onChange={(e) => set({ on: e.target.value })}/></label>
          <Link className="button ghost" href={`/buyers/${encodeURIComponent(c.code)}`}>{t("Open buyer")}</Link>
          {!a?.asks && <p role="alert">{t("Enter up to {amount}, and a day from tomorrow.", { amount: money(c.paise) })}</p>}
        </div>}
      </li>;
    })}</ul>
    {calls.length > SHOWN && <p><button type="button" className="ghost" aria-expanded={all} onClick={() => setAll(!all)}>{all ? t("Show fewer") : t("Show all {n} buyers", { n: calls.length })}</button></p>}

    {cases.length > 0 && <div className={css.result} aria-live="polite">
      <div className={css.top}><h3>{t("The next 30 days")}</h3><button type="button" className="ghost" onClick={() => setPlan({})}>{t("Reset")}</button></div>
      <div className="scroll-x" tabIndex={0} role="region" aria-label={t("The next 30 days")}><table>
        <thead><tr><td/>{cases.map(([name]) => <th key={name} scope="col" className="num">{name}</th>)}</tr></thead>
        <tbody>{rows.map(([label, value]) => <tr key={label}><th scope="row">{label}</th>{cases.map(([name, r]) => <td key={name} className="num">{value(r)}</td>)}</tr>)}</tbody>
      </table></div>
    </div>}
    <p className="hint">{t("An estimate from the amounts and days you choose. Nothing is saved or sent.")}{now.undated > 0 && ` ${t("The forecast leaves out {amount} that is late, disputed or from new buyers, because no day for it can be trusted.", { amount: money(now.undated) })}`}</p>
  </section>;
}
