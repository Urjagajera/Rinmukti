import Link from "next/link";
import { CashCells, money } from "@/components/CashCells";
import { Status } from "@/components/charts";
import { day } from "@/components/owner";
import { translator, type Lang } from "@/lib/i18n";
import type { CashOutcome } from "../../../../../packages/core/src/cashScenario";
import { ORDER_COST } from "../../../../../packages/core/src/orderCash";
import type { OrderCash } from "../../../../../packages/db/src/orderCash";

/** M78: what this order does to the credit limit and to the owner's cash. Two answers, kept apart. */
export function OrderCheck({ d, lang, buyer, toCheck }: { d: OrderCash; lang: Lang; buyer: string; /** Open questions about this buyer. Only an owner gets a number. */ toCheck: number }) {
  const t = translator(lang);
  if (!d.ready) return <div className="banner">{t("Enter your bank balance to see what this order does to your cash.")} <Link href="/cash">{t("Open Cash ahead")}</Link></div>;

  const on = (iso: string) => day(iso, lang), { limit, ask, terms } = d;
  const list = (names: string[]) => names.map((n) => (n === ORDER_COST ? t(ORDER_COST) : n)).join(", ");
  const mine = d.offer ?? d.credit, first = ask?.paise ?? terms.advance ?? 0, rest = terms.order - first;
  const part = (paise: number, date: string | null) => (paise && date ? `${money(paise)} · ${on(date)}` : t("Nothing"));
  const advanceOn = terms.advanceOn;
  const rows: Array<[string, string, string, CashOutcome]> = [
    [t("Without this order"), "", "", d.none],
    [t("All of it on credit"), t("Nothing"), part(terms.order, terms.restOn), d.credit],
    ...(d.offer ? [[t("Your terms"), part(terms.advance!, advanceOn), part(terms.order - terms.advance!, terms.restOn), d.offer] as [string, string, string, CashOutcome]] : []),
    ...(ask ? [[t("Suggested"), part(ask.paise, ask.on), part(rest, terms.restOn), ask.result] as [string, string, string, CashOutcome]] : []),
    ...(rest > 0 ? [[t("If the rest comes {n} days late", { n: d.slowest?.days ?? 15 }), part(first, ask?.on ?? advanceOn), part(rest, d.lateOn), d.late] as [string, string, string, CashOutcome]] : []),
  ];
  return <section className="cash-check" aria-labelledby="order-check">
    <h3 id="order-check">{t("Can you take this order?")}</h3>
    {toCheck > 0 && <div className="banner warning">{t(toCheck === 1 ? "One thing about this buyer needs checking first." : "{n} things about this buyer need checking first.", { n: toCheck })} <Link href={`/buyers/${encodeURIComponent(buyer)}#check`}>{t("Look at it")}</Link></div>}
    <div className={`banner ${d.verdict === "fine" ? "good" : "critical"}`}>
      <p><strong>{d.verdict === "fine" ? t("Yes, if the money comes on these dates.") : t("Not on these terms.")}</strong></p>
      <p><Status level={!limit ? "off" : limit.over ? "critical" : "good"}>{t("Credit limit")}</Status>{" "}
        {!limit ? t("No limit is set for this buyer, so only your cash is checked.") : limit.over ? t("{over} of this order is over the limit.", { over: money(limit.over) }) : t("This order fits the limit.")}</p>
      <p><Status level={mine.gap ? "critical" : "good"}>{t("Your cash")}</Status>{" "}
        {!mine.gap ? (d.keep ? t("You keep {keep} every day.", { keep: money(d.keep) }) : t("You never run short."))
          : mine.paying.length ? t("You run short on {date}, when you pay {names}.", { date: on(mine.shortOn!), names: list(mine.paying) }) : t("You run short on {date}.", { date: on(mine.shortOn!) })}</p>
    </div>
    {d.verdict !== "fine" && <p className="next"><strong>{t("Next:")}</strong> {
      ask ? <>{rest > 0 ? t("Ask for {first} by {date1}. The other {second} can wait until {date2}.", { first: money(ask.paise), date1: on(ask.on), second: money(rest), date2: on(terms.restOn) })
        : t("Ask for the full {first} by {date1}.", { first: money(ask.paise), date1: on(ask.on) })}{" "}
        {limit ? t("The limit needs an advance of {limit}, and your cash needs {cash}.", { limit: money(limit.need), cash: money(d.cashNeed) }) : ""}{" "}
        {limit && limit.need > d.cashNeed ? t("The limit needs more, so that is the amount to ask for.") : limit && limit.need < d.cashNeed ? t("Your cash needs more, so that is the amount to ask for.") : ""}{" "}
        {terms.cost > 0 && ask.on < terms.costOn ? t("It must be in your bank before you pay for the goods on {date}.", { date: on(terms.costOn) }) : ""}</>
      : d.verdict === "dates" ? t("Choose a later date for the balance so the advance can arrive first.")
      : d.verdict === "already" ? <>{t("You run short on {date} even without this order. Fix that first.", { date: on(d.none.shortOn!) })} <Link href="/">{t("See who can close the gap")}</Link></>
      : d.verdict === "before" ? t("The shortage comes before an advance could arrive. Agree a later date to pay for the goods.")
      : d.verdict === "too_small" ? t("You are missing more than this order is worth, so an advance alone cannot cover it.")
      : t("You run short even with the whole order paid. Look at what it costs you, and at your other payments.")}</p>}

    <div className="scroll-x" tabIndex={0} role="region" aria-label={t("Choices compared")}><table>
      <thead><tr><th scope="col">{t("Choice")}</th><th scope="col">{t("Advance")}</th><th scope="col">{t("The rest")}</th><th scope="col" className="num">{t("First short day")}</th><th scope="col" className="num">{t("Lowest balance")}</th><th scope="col" className="num">{d.keep ? t("Missing to keep {keep}", { keep: money(d.keep) }) : t("Money missing")}</th></tr></thead>
      <tbody>{rows.map(([name, a, b, r]) => <tr key={name}><th scope="row">{name}</th>{a ? <><td>{a}</td><td>{b}</td></> : <td colSpan={2} className="hint">{t("As forecast now")}</td>}<CashCells r={r} lang={lang}/></tr>)}</tbody>
    </table></div>
    <Link href="/cash#compare">{t("Compare cash scenarios")} →</Link>

    <ul className="hint">
      <li>{t("A forecast until {date}, not a promise. Nothing here is saved or sent.", { date: on(d.until) })}</li>
      {limit && limit.already > 0 && <li><strong>{t("Existing exposure remains {limit} over the limit.", { limit: money(limit.already) })}</strong></li>}
      {d.oldBalance !== null && <li><strong>{t("Your bank balance is {n} days old.", { n: d.oldBalance })}</strong> <Link href="/cash">{t("Update it")}</Link></li>}
      {terms.cost === 0 && <li><strong>{t("No cost is entered for this order, so what it takes from your cash is not counted.")}</strong></li>}
      {d.noOutgoings && <li><strong>{t("No salaries, rent or other payments are recorded, so a shortage may be missed.")}</strong> <Link href="/cash">{t("Add them")}</Link></li>}
      {d.sameDay && <li>{t("On {date} the money comes in on the same day you pay {names}. It may clear too late.", { date: on(d.sameDay.date), names: list(d.sameDay.paying) })}</li>}
      {rest > 0 && <li>{d.slowest ? t("{n} days late is the slowest of this buyer’s last {bills} paid bills.", { n: d.slowest.days, bills: d.slowest.bills }) : t("15 days late is only an example. This buyer has not paid late recently.")}</li>}
      {d.others.total > 0 && <li>{d.others.likelyLate ? t("Counts {total} from bills already sent by {date}, {late} of it from buyers likely to pay late.", { total: money(d.others.total), date: on(terms.restOn), late: money(d.others.likelyLate) })
        : t("Counts {total} from bills already sent by {date}.", { total: money(d.others.total), date: on(terms.restOn) })}</li>}
    </ul>
  </section>;
}
