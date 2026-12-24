"use client";
import { useState } from "react";
import { Icon } from "./Icon";
import { day } from "@/components/owner";
import { inr } from "@/lib/format";
import { translator, type Lang } from "@/lib/i18n";
import type { OwnerOverview } from "@/lib/ownerTypes";

const PLOT = 152;

/**
 * Late money left of today (oldest furthest away), coming money right of it, on one scale.
 * Every bill is on one side only: past its due date it is late, whatever date it is expected.
 */
export function TodayLine({ o, lang }: { o: OwnerOverview; lang: Lang }) {
  const t = translator(lang);
  /** "1–15 days late" or "Over 60 days late" from the API, in the reader's language. */
  const bucket = (name: string) => {
    const over = name.match(/^Over (\d+) days late$/);
    return over ? t("Over {n} days late", { n: over[1]! }) : t("{range} days late", { range: name.replace(/ days late$/, "") });
  };
  const [table, setTable] = useState(false);
  const late = o.ageing.slice(1).reverse();
  const coming = o.expectedByWeek;
  const comingTotal = coming.reduce((s, w) => s + w.amount, 0);
  const later = Math.max(0, o.summary.outstanding - o.summary.overdue - comingTotal);
  const max = Math.max(1, ...late.map((b) => b.amount), ...coming.map((w) => w.amount));
  const scale = Math.pow(10, Math.floor(Math.log10(max / 4)));
  const step = Math.max(1, Math.ceil(max / 4 / scale) * scale);
  const tick = (value: number) => {
    if (value >= 1e5) return inr(value, {compact:true, digits:1}).replace(".0 "," ").replace(" L","L").replace(" Cr","Cr");
    if (value >= 1000) return "₹" + value / 1000 + "k";
    return "₹" + value;
  };
  const bars = [
    ...late.map((b) => ({
      kind: "late" as const,
      label: b.bucket.replace(/ days late$/, "").replace(/^Over (\d+)$/, "$1+"),
      full: bucket(b.bucket),
      amount: b.amount,
      note: b.invoices === 1 ? t("1 bill") : t("{n} bills", { n: b.invoices }),
      count: b.invoices as number | null,
    })),
    ...coming.map((w, i) => ({
      kind: "come" as const,
      label: i === 0 ? t("This week") : day(w.weekStart, lang),
      full: i === 0 ? t("Expected this week") : t("Expected in the week from {date}", { date: day(w.weekStart, lang) }),
      amount: w.amount,
      note: "",
      count: null,
    })),
  ];
  const cols = { gridTemplateColumns: `repeat(${late.length}, minmax(0, 1fr)) 2px repeat(${coming.length}, minmax(0, 1fr))` };
  const withLine = <T,>(cells: T[], line: T) => [...cells.slice(0, late.length), line, ...cells.slice(late.length)];

  return (
    <section className="card outlook" aria-label={t("Late and coming money")}>
      <div className="section-title">
        <h2>{t("Collection outlook")}</h2>
        <div className="switcher">
          <button aria-label={t("Show as chart")} aria-pressed={!table} onClick={()=>setTable(false)}><Icon name="bars" size={17}/></button>
          <button aria-label={t("Show as table")} aria-pressed={table} onClick={()=>setTable(true)}><Icon name="table" size={16}/></button>
        </div>
      </div>
      <div className="legend">
        <span><i className="key late"/>{t("Overdue")} <b>{inr(o.summary.overdue,{compact:true})}</b></span>
        <span><i className="key come"/>{t("Expected")} <b>{inr(comingTotal,{compact:true})}</b></span>
      </div>
      {!table ? <div className="line-scroll">
        <div className="axis-grid" aria-hidden>
          {[4,3,2,1,0].map(m=><span key={m}>{tick(step*m)}</span>)}
        </div>
        <div className="line-plot" style={cols}>
          {withLine(
            bars.map((b) => (
              <div key={b.full} className={`col ${b.kind}`} tabIndex={0} aria-label={`${b.full}: ${inr(b.amount)}${b.note ? `, ${b.note}` : ""}`}>
                <span className="tip" aria-hidden>
                  <b>{inr(b.amount)}</b>
                  <br />
                  {b.full}
                  {b.note && ` · ${b.note}`}
                </span>
                <span className="bar" style={{ height: b.amount > 0 ? Math.max(3, Math.round((b.amount / (step * 4)) * PLOT)) : 0 }} />
              </div>
            )),
            <div key="today" className="today">
              <span>{t("Today")}</span>
            </div>,
          )}
        </div>
        <div className="line-labels" style={cols} aria-hidden>
          {withLine(
            bars.map((b) => <span key={b.full}>{b.label}</span>),
            <span key="today" />,
          )}
        </div>
        <div className="line-labels ends" aria-hidden>
          <span>{t("Days late")}</span>
          <span>{t("Week from")}</span>
        </div>
      </div> : (
        <table style={{ marginTop: 8 }}>
          <thead>
            <tr>
              <th>{t("When")}</th>
              <th className="num">{t("Bills")}</th>
              <th className="num">{t("Amount")}</th>
            </tr>
          </thead>
          <tbody>
            {bars.map((b) => (
              <tr key={b.full}>
                <td>{b.full}</td>
                <td className="num">{b.count ?? "—"}</td>
                <td className="num">{inr(b.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <details><summary>{t("How estimates work")}</summary>
        <p className="hint">{t("Expected collections cover the next {n} weeks, based on payment history and promises. Overdue bills are excluded.", { n: coming.length })}
        {later >= 1 && " " + t("Another {amount} is expected later or has no estimated date.", { amount: inr(later, { compact: true }) })}</p>
      </details>
    </section>
  );
}
