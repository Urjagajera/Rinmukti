import Link from "next/link";
import { AmountBars, day } from "@/components/owner";
import { inr, pct } from "@/lib/format";
import { ownerGet } from "@/lib/ownerApi";
import type { CashCycle } from "@/lib/ownerTypes";
import type { BeforePayment, CashStory } from "../../../../../packages/db/src/cashStory";

const monthName = (iso: string, last: boolean) =>
  last ? "Today" : new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" });
const daysText = (n: number | null) => (n === null ? "—" : `${n.toFixed(1)} days`);
const bills = (n: number) => `${n} ${n === 1 ? "bill" : "bills"}`;

const BEFORE: Record<BeforePayment, string> = {
  link: "Opened the payment link", promise: "Promised a date", follow_up: "You followed up", reminder: "Got a reminder",
  simulated_reminder: "Simulated reminder, not sent", nothing: "Nothing recorded",
};

export default async function CashCyclePage() {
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
      : sooner > 0 ? `Bills are paid ${sooner.toFixed(1)} days sooner than before.`
        : sooner < 0 ? `Not yet. Bills are paid ${(-sooner).toFixed(1)} days later than before.` : "No change yet in how long bills take to be paid.";
  const row = (label: string, a: string | number, b: string | number) => <tr><td>{label}</td><td className="num">{a}</td><td className="num">{b}</td></tr>;

  return (
    <>
      <div className="topbar"><div>
        <h1>Cash cycle</h1>
        <p className="sub">Are you being paid sooner? Measured only from your bills and the payments recorded here.</p>
      </div></div>
      {story.demo && <div className="banner warning"><strong>Demo data.</strong> These bills and payments are made up. They show how the page works, not what Rinmukti achieved for a real business.</div>}

      <section className="card scroll-x">
        <h2>{headline}</h2>
        {cc.remindersStartedOn !== null && <>
          {!enoughDays && <p>Your first reminder was {cc.daysSinceStart} {cc.daysSinceStart === 1 ? "day" : "days"} ago. This needs {cc.minDays} days, because early on only the quickest buyers have paid.</p>}
          {!enoughBills && <p>This needs {cc.minComparable} paid bills on each side. So far there are {before.invoicesPaid} from before and {since.invoicesPaid} since your first reminder.</p>}
          <table>
            <thead><tr><th/><th className="num">{cc.beforeWindowDays} days before</th><th className="num">Since {day(cc.remindersStartedOn)}</th></tr></thead>
            <tbody>
              {row("Bills paid", before.invoicesPaid, since.invoicesPaid)}
              {row("Average days from bill to payment", daysText(before.avgDaysToPay), daysText(since.avgDaysToPay))}
              {row("Average days paid after the due date", daysText(before.avgDaysLate), daysText(since.avgDaysLate))}
              {row(`Paid on time, within ${cc.graceDays} days of due`, pct(before.paidOnTimeShare), pct(since.paidOnTimeShare))}
              {row("Paid through the reminder link", "—", `${cc.viaReminderLink.payments} · ${inr(cc.viaReminderLink.amount)}`)}
            </tbody>
          </table>
          {cc.stillLate > 0 && <p><Link href="/receivables?due=overdue">{bills(cc.stillLate)} {cc.stillLate === 1 ? "is" : "are"} late and still unpaid</Link>. {cc.stillLate === 1 ? "It is" : "They are"} not in these averages, which count only paid bills.</p>}
          <p className="hint">This compares two periods. It does not prove that reminders made the difference. Seasons, new buyers and your own calls matter too.</p>
        </>}
        {cc.remindersStartedOn === null && <p>Simulated reminders do not count, because no buyer received them. You can <Link href="/settings/integrations">turn on real reminder emails</Link>.</p>}
      </section>

      <section className="grid two" style={{ marginTop: 16 }}>
        <div className="card scroll-x">
          <h2>What came before each payment</h2>
          <p className="hint">{inr(story.total.amount)} received in the last 30 days. Each payment is counted once, against the last thing that happened on that bill in the {story.lookbackDays} days before it.</p>
          {story.groups.length === 0 ? <p>No payment in the last 30 days.</p> : <>
            <table>
              <thead><tr><th>Last thing before it</th><th className="num">Payments</th><th className="num">Amount</th></tr></thead>
              <tbody>{story.groups.map((g) => <tr key={g.kind}><td>{BEFORE[g.kind]}</td><td className="num">{g.payments}</td><td className="num">{inr(g.amount)}</td></tr>)}
                <tr><td><strong>Total</strong></td><td className="num"><strong>{story.total.payments}</strong></td><td className="num"><strong>{inr(story.total.amount)}</strong></td></tr></tbody>
            </table>
            <p className="hint">“Before” does not mean “because of”. The buyer may have paid anyway.</p>
          </>}
        </div>
        <div className="card">
          <h2>Estimated days to collect, by month</h2>
          <AmountBars label="Days sales outstanding at each month end" valueLabel="Days" showShare={false}
            format={(n) => `${n.toFixed(0)} days`} formatExact={(n) => `${n.toFixed(1)} days`}
            rows={cc.dsoByMonth.map((m, i) => ({ name: monthName(m.asOf, i === cc.dsoByMonth.length - 1), amount: m.dso }))} />
          <p className="hint" style={{ marginTop: 12 }}>Money owed at each month end ÷ sales in the {cc.dsoPeriodDays} days before × {cc.dsoPeriodDays}. Lower is better. Accountants call this DSO.</p>
        </div>
      </section>

      {story.recent.length > 0 && <>
        <h2 style={{ marginTop: 24 }}>Latest payments</h2>
        <div className="sheet records">
          <table>
            <thead><tr><th>Paid</th><th>Bill</th><th className="num">Amount</th><th>Last thing before it</th></tr></thead>
            <tbody>{story.recent.map((r, n) => <tr key={n}>
              <td data-label="Paid">{day(r.paidOn)}<div className="hint">{r.source === "gateway" ? "Online" : "From your books"}</div></td>
              <td data-label="Bill"><Link href={`/receivables/${r.invoiceId}`}>{r.number}</Link><div className="hint"><Link href={`/buyers/${encodeURIComponent(r.buyerCode)}`}>{r.buyerName}</Link></div></td>
              <td data-label="Amount" className="num">{inr(r.amount)}</td>
              <td data-label="Last thing before it">{BEFORE[r.kind]}{r.actionOn && <div className="hint">{day(r.actionOn)}</div>}</td>
            </tr>)}</tbody>
          </table>
        </div>
        <p className="hint">Payments from your books have a date but no time, so anything on the same day is not counted as coming first.</p>
      </>}
    </>
  );
}
