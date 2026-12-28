import { getLabels } from "@/lib/lang";
import { LOCALE, type Lang } from "@/lib/i18n";
import { rich } from "@/lib/rich";
import Link from "next/link";
import { AmountBars, day } from "@/components/owner";
import { inr, pct } from "@/lib/format";
import { ownerGet } from "@/lib/ownerApi";
import { SOURCE_LABEL, type CashCycle } from "@/lib/ownerTypes";
import type { BeforePayment, CashStory } from "../../../../../packages/db/src/cashStory";
import { Sooner } from "./Sooner";

const monthName = (iso: string, lang: Lang) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString(LOCALE[lang], { month: "short", year: "2-digit", timeZone: "UTC" });
const daysText = (n: number | null) => (n === null ? "—" : `${n.toFixed(1)} days`);
const bills = (n: number) => `${n} ${n === 1 ? "bill" : "bills"}`;

const BEFORE: Record<BeforePayment, string> = {
  link: "Opened the payment link", promise: "Promised a date", follow_up: "You followed up", reminder: "Got a reminder",
  simulated_reminder: "Simulated reminder, not sent", nothing: "Nothing recorded",
};

export default async function CashCyclePage() {
  const { lang, t, say } = await getLabels();
  const cc = await ownerGet<CashCycle & { story: CashStory }>("/api/owner/cash-cycle");
  const { before, since, story } = cc;
  // Both sides need enough paid bills, or one slow buyer decides the answer. In the first weeks only quick payers
  // have paid, which looks like an improvement and is not one.
  const enoughBills = Math.min(before.invoicesPaid, since.invoicesPaid) >= cc.minComparable;
  const enoughDays = cc.daysSinceStart >= cc.minDays;
  const enough = enoughBills && enoughDays;
  const sooner = enough ? Math.round((before.avgDaysToPay! - since.avgDaysToPay!) * 10) / 10 : null;
  const headline = cc.remindersStartedOn === null ? "The comparison starts with your first real reminder."
    : sooner === null ? "Too early to say if you are being paid sooner."
      : sooner > 0 ? t("Bills are paid {n} days sooner than before.", { n: sooner.toFixed(1) })
        : sooner < 0 ? t("Not yet. Bills are paid {n} days later than before.", { n: (-sooner).toFixed(1) }) : "No change yet in how long bills take to be paid.";
  const row = (label: string, a: string | number, b: string | number) => <tr><td>{say(label)}</td><td className="num">{say(String(a))}</td><td className="num">{say(String(b))}</td></tr>;

  return (
    <>
      <div className="topbar"><div>
        <h1>{t("Cash cycle")}</h1>
        <p className="sub">{t("Are you being paid sooner? Measured only from your bills and the payments recorded here.")}</p>
      </div></div>
      {story.demo && <div className="banner warning">{rich(t("{link} These bills and payments are made up. They show how the page works, not what Rinmukti achieved for a real business."), { link: <strong>{t("Demo data.")}</strong> })}</div>}

      <section className="card scroll-x">
        <h2>{say(headline)}</h2>
        {cc.remindersStartedOn !== null && <>
          {!enoughDays && <p>{t(cc.daysSinceStart === 1 ? "Your first reminder was {daysSinceStart} day ago. This needs {minDays} days, because early on only the quickest buyers have paid." : "Your first reminder was {daysSinceStart} days ago. This needs {minDays} days, because early on only the quickest buyers have paid.", { daysSinceStart: cc.daysSinceStart, minDays: cc.minDays })}</p>}
          {!enoughBills && <p>{t("This needs {minComparable} paid bills on each side. So far there are {invoicesPaid} from before and {invoicesPaid2} since your first reminder.", { minComparable: cc.minComparable, invoicesPaid: before.invoicesPaid, invoicesPaid2: since.invoicesPaid })}</p>}
          <table>
            <thead><tr><th/><th className="num">{t("{x} days before", { x: cc.beforeWindowDays })}</th><th className="num">{t("Since {x}", { x: day(cc.remindersStartedOn, lang) })}</th></tr></thead>
            <tbody>
              {row("Bills paid", before.invoicesPaid, since.invoicesPaid)}
              {row("Average days from bill to payment", daysText(before.avgDaysToPay), daysText(since.avgDaysToPay))}
              {row("Average days paid after the due date", daysText(before.avgDaysLate), daysText(since.avgDaysLate))}
              {row(t("Paid on time, within {n} days of due", { n: cc.graceDays }), pct(before.paidOnTimeShare), pct(since.paidOnTimeShare))}
              {row("Paid through the reminder link", "—", `${cc.viaReminderLink.payments} · ${inr(cc.viaReminderLink.amount)}`)}
            </tbody>
          </table>
          {cc.stillLate > 0 && <p>{rich(t(cc.stillLate === 1 ? "{link}. It is not in these averages, which count only paid bills." : "{link}. They are not in these averages, which count only paid bills."), { link: <Link href="/receivables?due=overdue">{t(cc.stillLate === 1 ? "{stillLate} is late and still unpaid" : "{stillLate} are late and still unpaid", { stillLate: say(bills(cc.stillLate)) })}</Link> })}</p>}
          <p className="hint">{t("This compares two periods. It does not prove that reminders made the difference. Seasons, new buyers and your own calls matter too.")}</p>
        </>}
        {cc.remindersStartedOn === null && <p>{rich(t("Simulated reminders do not count, because no buyer received them. You can {link}."), { link: <Link href="/settings/integrations">{t("turn on real reminder emails")}</Link> })}</p>}
      </section>

      <section className="grid two" style={{ marginTop: 16 }}>
        <div className="card scroll-x">
          <h2>{t("What came before each payment")}</h2>
          <p className="hint">{t("{amount} received in the last 30 days. Each payment is counted once, against the last thing that happened on that bill in the {lookbackDays} days before it.", { amount: inr(story.total.amount), lookbackDays: story.lookbackDays })}</p>
          {story.groups.length === 0 ? <p>{t("No payment in the last 30 days.")}</p> : <>
            <table>
              <thead><tr><th>{t("Last thing before it")}</th><th className="num">{t("Payments")}</th><th className="num">{t("Amount")}</th></tr></thead>
              <tbody>{story.groups.map((g) => <tr key={g.kind}><td>{say(BEFORE[g.kind])}</td><td className="num">{g.payments}</td><td className="num">{inr(g.amount)}</td></tr>)}
                <tr><td><strong>{t("Total")}</strong></td><td className="num"><strong>{story.total.payments}</strong></td><td className="num"><strong>{inr(story.total.amount)}</strong></td></tr></tbody>
            </table>
            <p className="hint">{t("“Before” does not mean “because of”. The buyer may have paid anyway.")}</p>
          </>}
        </div>
        <div className="card">
          <h2>{t("Estimated days to collect, by month")}</h2>
          <AmountBars label={t("Days sales outstanding at each month end")} valueLabel={t("Days")} showShare={false} lang={lang}
            format={(n) => say(`${n.toFixed(0)} days`)} formatExact={(n) => say(`${n.toFixed(1)} days`)}
            rows={cc.dsoByMonth.map((m, i) => ({ name: i === cc.dsoByMonth.length - 1 ? t("Today") : monthName(m.asOf, lang), amount: m.dso }))} />
          <p className="hint" style={{ marginTop: 12 }}>{t("Money owed at each month end ÷ sales in the {dsoPeriodDays} days before × {dsoPeriodDays}. Lower is better. Accountants call this DSO.", { dsoPeriodDays: cc.dsoPeriodDays })}</p>
        </div>
      </section>

      {story.recent.length > 0 && <details style={{ marginTop: 16 }}>
        <summary>{t("How each payment was counted")}</summary>
        <div className="sheet records">
          <table>
            <thead><tr><th>{t("Paid on")}</th><th>{t("Bill")}</th><th className="num">{t("Amount")}</th><th>{t("Last thing before it")}</th></tr></thead>
            <tbody>{story.recent.map((r, n) => <tr key={n}>
              <td data-label={t("Paid on")}>{day(r.paidOn, lang)}<div className="hint">{t(SOURCE_LABEL[r.source])}</div></td>
              <td data-label={t("Bill")}><Link href={`/receivables/${r.invoiceId}`}>{r.number}</Link><div className="hint"><Link href={`/buyers/${encodeURIComponent(r.buyerCode)}`}>{r.buyerName}</Link></div></td>
              <td data-label={t("Amount")} className="num">{inr(r.amount)}</td>
              <td data-label={t("Last thing before it")}>{say(BEFORE[r.kind])}{r.actionOn && <div className="hint">{day(r.actionOn, lang)}</div>}</td>
            </tr>)}</tbody>
          </table>
        </div>
        <p className="hint">{t("Payments that were not made online have a date but no time, so anything on the same day is not counted as coming first.")}</p>
      </details>}

      {/* An estimate, so it comes after everything that was measured. */}
      <Sooner sales={Math.round((cc.periodSales * 365) / cc.dsoPeriodDays / 1000) * 1000} days={Math.round(cc.dsoByMonth.at(-1)?.dso ?? 0)} basis={cc.dsoPeriodDays} />
    </>
  );
}
