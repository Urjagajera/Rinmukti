import { LOCALE } from "@/lib/i18n";
import { getLabels } from "@/lib/lang";
import Link from "next/link";
import { AGENDA, agendaLabel } from "@/components/agenda";
import { inr } from "@/lib/format";
import { mayI } from "@/lib/me";
import { ownerGet } from "@/lib/ownerApi";
import type { AgendaItem } from "../../../../../packages/db/src/agenda";
import type { PlanDate } from "../../../../../packages/db/src/installments";

interface Month { today: string; month: string; first: string; last: string; items: AgendaItem[]; plans: PlanDate[] }

const shift = (month: string, by: number) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
};
const SHOWN = 3;
const STEP = { paid: "Paid", late: "Due now", next: "Coming", off: "Not agreed yet" } as const;

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { lang, t, say } = await getLabels();
  const { month } = await searchParams;
  const valid = typeof month === "string" && /^20\d{2}-(0[1-9]|1[0-2])$/.test(month);
  const c = await ownerGet<Month>(`/api/owner/calendar${valid ? `?month=${month}` : ""}`);
  const calls = await mayI("collect");
  // Installments come from their plans, so that paid, late and requested ones show too.
  const byDay = Map.groupBy([...c.plans, ...c.items.filter((i) => i.kind !== "installment")], (i) => i.date);
  const days = Array.from({ length: Number(c.last.slice(8)) }, (_, n) => `${c.month}-${String(n + 1).padStart(2, "0")}`);
  // Weeks start on Monday.
  const offset = (new Date(`${c.first}T00:00:00Z`).getUTCDay() + 6) % 7;
  const title = new Date(`${c.first}T00:00:00Z`).toLocaleDateString(LOCALE[lang], { month: "long", year: "numeric", timeZone: "UTC" });
  const coming = c.items.filter((i) => ["bill", "promise", "installment"].includes(i.kind)).reduce((s, i) => s + i.amount, 0);
  const step = (p: PlanDate) => {
    const label = `${t("Installment {n} of {of}", { n: p.step, of: p.of })} · ${t(STEP[p.state])}`;
    const amount = p.state === "late" || p.state === "next" ? p.remaining : p.paise;
    return <li key={`p${p.plan}:${p.step}`}><Link className={`entry ${p.state}`} href={`/installments?q=${encodeURIComponent(p.bill)}#plan-${p.plan}`} title={`${label}: ${p.buyerName}, ${p.bill}, ${inr(amount / 100)}`}>
      <b>{inr(amount / 100, { compact: true })}</b> {p.buyerName}<small>{label}</small></Link></li>;
  };
  const entry = (i: AgendaItem | PlanDate) => "plan" in i ? step(i) : <li key={i.key}>
    <Link className={`entry ${i.date < c.today && i.kind !== "dispute" && i.kind !== "proof" ? "late" : ""}`} href={AGENDA[i.kind].href(i, calls)} title={`${say(agendaLabel(i, c.today))}: ${i.buyerName}, ${i.invoiceNumber}, ${inr(i.amount)}`}>
      <b>{i.time ?? inr(i.amount, { compact: true })}</b> {i.buyerName}<small>{say(agendaLabel(i, c.today))}</small>
    </Link>
  </li>;
  return (
    <>
      <div className="topbar">
        <div><h1>{title}</h1><p className="sub">{t("{coming} due, promised or in installments. Dates and times are for India.", { coming: inr(coming) })}</p></div>
        <nav className="quick" aria-label={t("Month")}>
          <Link className="button ghost" href={`/calendar?month=${shift(c.month, -1)}`}>{t("Previous")}</Link>
          <Link className="button ghost" href="/calendar">{t("This month")}</Link>
          <Link className="button ghost" href={`/calendar?month=${shift(c.month, 1)}`}>{t("Next")}</Link>
        </nav>
      </div>
      <div className="weekdays" aria-hidden>{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <span key={d}>{say(d)}</span>)}</div>
      <ol className="month">
        {days.map((d, n) => {
          const items = byDay.get(d) ?? [];
          return <li key={d} className={[items.length ? "" : "empty", d === c.today ? "now" : ""].join(" ")} style={n === 0 ? { gridColumnStart: offset + 1 } : undefined}>
            <time dateTime={d}>{n + 1}<span className="weekday"> {new Date(`${d}T00:00:00Z`).toLocaleDateString(LOCALE[lang], { weekday: "long", timeZone: "UTC" })}</span>{d === c.today && t("· Today")}</time>
            <ul>{items.slice(0, SHOWN).map(entry)}</ul>
            {items.length > SHOWN && <details><summary>{t("{n} more", { n: items.length - SHOWN })}</summary><ul>{items.slice(SHOWN).map(entry)}</ul></details>}
          </li>;
        })}
      </ol>
      {byDay.size === 0 && <p className="hint">{t("Nothing is due this month.")}</p>}
    </>
  );
}
