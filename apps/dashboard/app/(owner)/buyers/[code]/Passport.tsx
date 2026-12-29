import Link from "next/link";
import { Status } from "@/components/charts";
import { day } from "@/components/owner";
import { REVIEW } from "@/components/reviews";
import { inr } from "@/lib/format";
import { translator, type Key, type Lang } from "@/lib/i18n";
import { promiseNotes } from "@/lib/promiseWords";
import type { BuyerPassport } from "../../../../../../packages/db/src/buyerPassport";
import type { BuyerReview } from "../../../../../../packages/db/src/buyerReviews";

type Level = "good" | "warning" | "critical" | "off";
const STANDING: Record<BuyerPassport["standing"]["state"], [Level, Key, Key]> = {
  differs: ["critical", "Details differ", "Compare the document with the saved GSTIN, then record a new check."],
  checked: ["good", "Checked by you", "Nothing to do until the details change."],
  compared: ["good", "PAN matches the GSTIN", "For more certainty, look the GSTIN up on the GST portal."],
  unavailable: ["off", "The check was not available", "Try the portal again later. This says nothing about the buyer."],
  outdated: ["warning", "Checked before the details changed", "Check the new details once."],
  unchecked: ["off", "Not checked yet", "Save the GSTIN and check it once before a large order."],
};

/** M97: four questions before selling on credit, each with its own evidence. There is no score over all of them. */
export function Passport({ p, code, lang, identity, answer }: { p: BuyerPassport; code: string; lang: Lang; identity: React.ReactNode; answer: (fd: FormData) => Promise<void> }) {
  const t = translator(lang), rupees = (paise: number) => inr(paise / 100), on = (iso: string) => day(iso, lang);
  const r = p.reliability, [level, name, next] = STANDING[p.standing.state], order = `/credit?buyer=${encodeURIComponent(code)}`;
  const waiting = p.reviews.filter((v) => v.state === "open" || v.state === "reviewing"), answered = p.reviews.filter((v) => !waiting.includes(v));
  const facts = (v: BuyerReview) => Object.fromEntries(Object.entries({ bill: v.facts.bill, paise: v.facts.paise !== undefined && rupees(v.facts.paise), usualPaise: v.facts.usualPaise !== undefined && rupees(v.facts.usualPaise),
    recent: v.facts.recent, before: v.facts.before, dates: v.facts.dates, on: v.facts.on && on(v.facts.on) }).map(([k, x]) => [k, x === undefined || x === false ? "" : String(x)]));
  const why = (v: BuyerReview) => t(REVIEW[v.reason].why, facts(v));
  const paysLate = r.trend?.direction === "slower" || (r.settled >= 3 && r.onTime * 2 < r.settled);
  const { room } = p.terms;
  return <section className="passport" aria-labelledby="passport">
    <h2 id="passport">{t("Before you sell on credit")}</h2>
    <p className="hint">{t("Four separate questions. Papers that match do not mean they pay on time, and paying late does not mean the papers are wrong.")}</p>

    <article id="who"><h3>{t("Who am I dealing with?")}</h3><div>
      <p><Status level={level}>{t(name)}</Status>{p.standing.at && <span className="hint"> {on(p.standing.at.slice(0, 10))}</span>}</p>
      <p className="hint">{t("From checks you recorded here. Rinmukti does not ask the GST or PAN office.")}</p>
      <p><strong>{t("Next:")}</strong> {t(next)}</p>
      {identity}
    </div></article>

    <article id="paid"><h3>{t("How have they paid us?")}</h3><div>
      {r.settled === 0 ? <p><Status level="off">{t("No payment history yet")}</Status></p> : <>
        <p><Status level={paysLate ? "warning" : "good"}>{t("{onTime} of {n} bills paid on time", { onTime: r.onTime, n: r.settled })}</Status>
          {r.typicalLate !== null && <> {t("When late, usually {n} days.", { n: r.typicalLate })}</>}</p>
        {r.trend && <p>{t(r.trend.direction === "slower" ? "Getting slower: {recent} days late on average for the last three bills, {before} for the three before."
          : r.trend.direction === "faster" ? "Getting better: {recent} days late on average for the last three bills, {before} for the three before."
          : "Steady: {recent} days late on average for the last three bills, {before} for the three before.", { recent: r.trend.recent, before: r.trend.before })}</p>}
        {r.settled < 3 && <p className="hint">{t("Only a few settled bills, so this can change quickly.")}</p>}
      </>}
      <p>{t("Owed now: {owed}. Overdue: {overdue}. In dispute: {disputed}.", { owed: rupees(r.outstanding), overdue: rupees(r.overdue), disputed: rupees(r.disputed) })}</p>
      {r.promises.settled > 0 && <p>{t("Promised dates kept: {kept} of {n}.", { kept: r.promises.kept, n: r.promises.settled })} {promiseNotes(r.promises, t)}</p>}
      {r.nextPromise && <p>{t("Still to come: {n} promised, the next on {date}.", { n: r.promisedDates, date: on(r.nextPromise) })}</p>}
      <p className="hint">{t("Bills settled in the last 180 days, without disputed ones, and promised dates of the last 90 days.")}{r.disputedBefore > 0 && <> {t("Left out after a dispute: {n}.", { n: r.disputedBefore })}</>}</p>
      <p><strong>{t("Next:")}</strong> {r.overdue > 0 ? t("Collect what is overdue before you add to it.") : r.settled === 0 ? t("Start with a small order or an advance.") : paysLate ? t("Ask for an advance on the next order.") : t("Nothing to do now.")}</p>
      {r.records.length > 0 && <details><summary>{t("See the bills behind this")}</summary><ul>{r.records.map((b) => <li key={b.id}><Link href={`/receivables/${b.id}`}>{b.number}</Link> · {on(b.paidOn)} · {b.late ? t(b.late === 1 ? "{n} day late" : "{n} days late", { n: b.late }) : t("On time")}</li>)}</ul></details>}
    </div></article>

    <article id="check"><h3>{t("What needs checking?")}</h3><div>
      {waiting.length === 0 && <p><Status level="good">{t("Nothing right now")}</Status></p>}
      {waiting.map((v) => { const { label, next: step, href } = REVIEW[v.reason]; return <form key={v.id} action={answer} className="review">
        <input type="hidden" name="id" value={v.id}/><input type="hidden" name="from" value={v.state}/>
        <p><Status level="warning">{t(label)}</Status> <span className="hint">{on(v.seenOn)}{v.state === "reviewing" && ` · ${t("You are checking this")}`}</span></p>
        <p>{why(v)} {href && <Link href={href(v)}>{t("See the record")}</Link>}</p>
        <p><strong>{t("Next:")}</strong> {t(step)}</p>
        <details open={v.state === "reviewing"}><summary>{t("Answer this")}</summary>
          <label>{t("What did you find?")}<input name="note" required minLength={3} maxLength={300} autoComplete="off"/></label>
          <div className="quick">
            <button name="to" value="dismissed">{t("It is fine")}</button>
            <button name="to" value="resolved" className="ghost">{t("I sorted it out")}</button>
            {v.state === "open" && <button name="to" value="reviewing" className="ghost" formNoValidate>{t("I am checking")}</button>}
          </div>
        </details>
      </form>; })}
      <p className="hint">{t("Found by simple rules in your own records. It is a reason to look, not proof of anything, and it changes no bill, limit or reminder.")}</p>
      {answered.length > 0 && <details><summary>{t("Answered before ({n})", { n: answered.length })}</summary><ul>{answered.map((v) => <li key={v.id}>
        <strong>{t(REVIEW[v.reason].label)}</strong> · {v.reviewer === "rinmukti" ? t("Closed by itself, because the records changed") : v.state === "dismissed" ? t("You said it is fine") : t("You sorted it out")}{v.reviewedAt && ` · ${on(v.reviewedAt.slice(0, 10))}`}
        <div>{why(v)}</div>{v.note && <div>“{v.note}”</div>}
        {v.reviewer !== "rinmukti" && <form action={answer}><input type="hidden" name="id" value={v.id}/><input type="hidden" name="from" value={v.state}/><button className="ghost" name="to" value="open">{t("Open again")}</button></form>}
      </li>)}</ul></details>}
    </div></article>

    <article id="terms"><h3>{t("What terms could work?")}</h3><div>
      <p><Status level={room === "unknown" ? "off" : room === "open" ? "good" : room === "over" ? "critical" : "warning"}>{
        room === "unknown" ? t("No credit limit is known") : room === "over" ? t("Already {over} over the limit", { over: rupees(p.terms.outstanding - p.terms.limit!) })
        : room === "advance" ? t("No credit is left, so a new order needs a full advance") : t("{left} of {limit} is left", { left: rupees(p.terms.available!), limit: rupees(p.terms.limit!) })}</Status></p>
      <p className="hint">{p.terms.limit === null ? t("There is too little history to suggest one, and you have not set one. That is not the same as no credit.") : p.terms.own ? t("The limit you set, less what they owe on {date}.", { date: on(p.asOf) }) : t("A suggested limit from their paid bills, less what they owe on {date}.", { date: on(p.asOf) })}</p>
      <p><strong>{t("Next:")}</strong> <Link href={order}>{t("Check a new order against this and your cash")}</Link></p>
    </div></article>
  </section>;
}
