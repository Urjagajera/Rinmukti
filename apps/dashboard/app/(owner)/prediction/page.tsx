import { getLabels } from "@/lib/lang";
import { rich } from "@/lib/rich";
import Link from "next/link";
import { Find } from "@/components/Find";
import { BandStatus, day } from "@/components/owner";
import { ownerGet } from "@/lib/ownerApi";
import type { PredictionCheck } from "../../../../../packages/db/src/predictionCheck";

export default async function PredictionPage() {
  const { lang, t, say } = await getLabels();
  const days = (n: number) => say(`${n} ${n === 1 ? "day" : "days"}`);
  const bills = (n: number) => say(`${n} ${n === 1 ? "bill" : "bills"}`);
  const outcome = (n: number | null) => (n === null ? t("Still unpaid") : n === 0 ? t("On the due date") : n < 0 ? t("{days} early", { days: days(-n) }) : t("{days} late", { days: days(n) }));
  const p = await ownerGet<PredictionCheck>("/api/owner/prediction");
  const s = p.summary;
  const ours = s.watchOrWorse;
  const simple = s.lastTime;
  /** A share only when enough bills stand behind it, and always with the counts. */
  const share = (n: number, of: number) => (of === 0 ? "—" : of < p.minBills ? t("{n} of {of}", { n, of }) : `${Math.round((n / of) * 100)}% (${t("{n} of {of}", { n, of })})`);

  const gain = ours.caught - simple.caught;
  const extra = ours.falseAlarms - simple.falseAlarms;
  const more = (n: number) => (n === 0 ? t("the same number of") : t(n > 0 ? "{n} more" : "{n} fewer", { n: Math.abs(n) }));
  const verdict = gain > 0 && extra <= gain ? "Rinmukti did better than a simple guess." : gain < 0 || extra > gain ? "Rinmukti did no better than a simple guess." : "Rinmukti did about as well as a simple guess.";

  return (
    <>
      <div className="topbar"><div>
        <h1>{t("Prediction check")}</h1>
        <p className="sub">{t("How often Rinmukti would have been right about your past bills, {checkDays} before each due date.", { checkDays: days(p.checkDays) })}</p>
      </div></div>

      {p.demo && <div className="banner warning">{rich(t("{link} These buyers were made up with fixed payment habits. This shows that the check works, not how accurate Rinmukti is for a real business."), { link: <strong>{t("Demo data.")}</strong> })}</div>}

      {!p.enough ? (<section className="card">
          <h2>{t("Too early to say")}</h2>
          <p>{t("{far} This page needs at least {minBills} bills whose due date has passed.", { far: s.bills === 0 ? t("No past bill can be checked yet.") : t("Only {bills} can be checked so far.", { bills: bills(s.bills) }), minBills: p.minBills })}</p>
          <p>{rich(t("{link} to see it sooner."), { link: <Link href="/upload">{t("Upload older bills with their paid dates")}</Link> })}</p>
        </section>) : (<>
          <section className="card">
            <h2>{say(verdict)}</h2>
            <p>{t("Of {late} bills that were paid late, Rinmukti would have warned you about {caught}. That is {gain} late bills and {extra} false alarms, compared with guessing that each buyer pays as late as last time.", { late: s.late, caught: ours.caught, gain: more(gain), extra: more(extra) })}</p>
            <div className="scroll-x wrap">
              <table>
                <thead><tr><th>{t("{bills}, due {from} to {to}", { bills: bills(s.bills), from: day(p.from, lang), to: day(p.to, lang) })}</th><th className="num">Rinmukti</th><th className="num">{t("Same as last time")}</th></tr></thead>
                <tbody>
                  <tr><td>{t("Late bills it warned about")}</td><td className="num">{share(ours.caught, s.late)}</td><td className="num">{share(simple.caught, s.late)}</td></tr>
                  <tr><td>{t("Warnings that were wrong")}</td><td className="num">{share(ours.falseAlarms, ours.flagged)}</td><td className="num">{share(simple.falseAlarms, simple.flagged)}</td></tr>
                  <tr><td>{t("Typical error in the payment date")}</td>
                    <td className="num">{ours.medianErrorDays === null ? "—" : days(ours.medianErrorDays)}</td><td className="num">{simple.medianErrorDays === null ? "—" : days(simple.medianErrorDays)}</td></tr>
                </tbody>
              </table>
            </div>
            <p className="hint">{t("A warning means “Watch” or “Likely late”. “Likely late” alone is for the worst payers: {flagged}, {falseAlarms} of them wrong.", { flagged: bills(s.likelyLate.flagged), falseAlarms: s.likelyLate.falseAlarms })}</p>
          </section>
          {s.newBuyers.bills > 0 && <p style={{ margin: "16px 0" }}>{rich(t("{link} {late} of them turned out late. There was nothing to go on, so treat a new buyer as unknown, not as safe."), { link: <strong>{t("{bills} came from buyers with no paid bill yet.", { bills: bills(s.newBuyers.bills) })}</strong>, late: s.newBuyers.late })}</p>}
        </>)}

      {p.recent.length > 0 && <>
        <h2 style={{ marginTop: 24 }}>{t("Bill by bill")}</h2>
        <Find label="Bill or buyer" groups={[{ value: "wrong", label: "Missed or false alarm" }]}><div className="sheet records">
          <table>
            <thead><tr><th>{t("Bill")}</th><th>{t("Due")}</th><th>{t("{checkDays} before", { checkDays: days(p.checkDays) })}</th><th>{t("Expected")}</th><th>{t("What happened")}</th><th>{t("Result")}</th></tr></thead>
            <tbody>{p.recent.map((b) => {
              const warned = b.band !== "LOW";
              return <tr key={b.id} data-find={`${b.number} ${b.buyerName}`} data-group={warned !== b.late && !(b.lastTimeDaysLate === null && !warned) ? "wrong" : ""}>
                <td data-label={t("Bill")}><Link href={`/receivables/${b.id}`}>{b.number}</Link><div className="hint">{b.buyerName}</div></td>
                <td data-label={t("Due")}>{day(b.dueDate, lang)}</td>
                <td data-label={t("Prediction")}><BandStatus band={b.band} isNew={b.lastTimeDaysLate === null} lang={lang}/></td>
                <td data-label={t("Expected")}>{b.expectedDaysLate === null ? t("New buyer, no estimate") : outcome(b.expectedDaysLate)}</td>
                <td data-label={t("What happened")}>{outcome(b.actualDaysLate)}</td>
                <td data-label={t("Result")}>{b.lastTimeDaysLate === null && !warned ? t("No prediction") : warned === b.late ? t("Right") : warned ? t("False alarm") : t("Missed")}</td>
              </tr>;
            })}</tbody>
          </table>
        </div></Find>
        {s.bills > p.recent.length && <p className="hint">{t("The latest {n} of {bills} bills.", { n: p.recent.length, bills: s.bills })}</p>}
      </>}

      <details style={{ marginTop: 16 }}><summary>{t("How this is worked out")}</summary>
        <ul className="hint">
          <li>{t("Each past bill is scored again as if it were {checkDays} before its due date, using only payments, reminders and promises from before that day.", { checkDays: days(p.checkDays) })}</li>
          <li>{rich(t("Late means more than {graceDays} after the due date, or still unpaid after that. You can change those days in {link}."), { graceDays: days(p.graceDays), link: <Link href="/settings">{t("Settings")}</Link> })}</li>
          <li>{t("Bills whose due date has not passed are left out, because nobody knows yet.{check}{off}", { check: (p.left.paidBeforeCheck > 0 && ` ${t("So are {x} already paid by the check day.", { x: bills(p.left.paidBeforeCheck) })}`) || "", off: (p.left.disputedOrWrittenOff > 0 && ` ${t("So are {x} in dispute or written off.", { x: bills(p.left.disputedOrWrittenOff) })}`) || "" })}</li>
          <li>{t("It uses today’s rules on old bills. Past results do not guarantee what a buyer does next.")}</li>
        </ul>
      </details>
    </>
  );
}
