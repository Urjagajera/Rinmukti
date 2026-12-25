import Link from "next/link";
import { BandStatus, day } from "@/components/owner";
import { ownerGet } from "@/lib/ownerApi";
import type { PredictionCheck } from "../../../../../packages/db/src/predictionCheck";

const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
const bills = (n: number) => `${n} ${n === 1 ? "bill" : "bills"}`;
const outcome = (n: number | null) => (n === null ? "Still unpaid" : n === 0 ? "On the due date" : n < 0 ? `${days(-n)} early` : `${days(n)} late`);

export default async function PredictionPage() {
  const p = await ownerGet<PredictionCheck>("/api/owner/prediction");
  const s = p.summary;
  const ours = s.watchOrWorse;
  const simple = s.lastTime;
  /** A share only when enough bills stand behind it, and always with the counts. */
  const share = (n: number, of: number) => (of === 0 ? "—" : of < p.minBills ? `${n} of ${of}` : `${Math.round((n / of) * 100)}% (${n} of ${of})`);

  const gain = ours.caught - simple.caught;
  const extra = ours.falseAlarms - simple.falseAlarms;
  const more = (n: number) => (n === 0 ? "the same number of" : `${Math.abs(n)} ${n > 0 ? "more" : "fewer"}`);
  const verdict = gain > 0 && extra <= gain ? "Rinmukti did better than a simple guess." : gain < 0 || extra > gain ? "Rinmukti did no better than a simple guess." : "Rinmukti did about as well as a simple guess.";

  return (
    <>
      <div className="topbar"><div>
        <h1>Prediction check</h1>
        <p className="sub">How often Rinmukti would have been right about your past bills, {days(p.checkDays)} before each due date.</p>
      </div></div>

      {p.demo && <div className="banner warning"><strong>Demo data.</strong> These buyers were made up with fixed payment habits. This shows that the check works, not how accurate Rinmukti is for a real business.</div>}

      {!p.enough ? (
        <section className="card">
          <h2>Too early to say</h2>
          <p>{s.bills === 0 ? "No past bill can be checked yet." : `Only ${bills(s.bills)} can be checked so far.`} This page needs at least {p.minBills} bills whose due date has passed.</p>
          <p><Link href="/upload">Upload older bills with their paid dates</Link> to see it sooner.</p>
        </section>
      ) : (
        <>
          <section className="card">
            <h2>{verdict}</h2>
            <p>Of {s.late} bills that were paid late, Rinmukti would have warned you about {ours.caught}. That is {more(gain)} late bills and {more(extra)} false alarms, compared with guessing that each buyer pays as late as last time.</p>
            <div className="scroll-x">
              <table>
                <thead><tr><th>{bills(s.bills)}, due {day(p.from)} to {day(p.to)}</th><th className="num">Rinmukti</th><th className="num">Same as last time</th></tr></thead>
                <tbody>
                  <tr><td>Late bills it warned about</td><td className="num">{share(ours.caught, s.late)}</td><td className="num">{share(simple.caught, s.late)}</td></tr>
                  <tr><td>Warnings that were wrong</td><td className="num">{share(ours.falseAlarms, ours.flagged)}</td><td className="num">{share(simple.falseAlarms, simple.flagged)}</td></tr>
                  <tr><td>Typical error in the payment date</td>
                    <td className="num">{ours.medianErrorDays === null ? "—" : days(ours.medianErrorDays)}</td><td className="num">{simple.medianErrorDays === null ? "—" : days(simple.medianErrorDays)}</td></tr>
                </tbody>
              </table>
            </div>
            <p className="hint">A warning means “Watch” or “Likely late”. “Likely late” alone is for the worst payers: {bills(s.likelyLate.flagged)}, {s.likelyLate.falseAlarms} of them wrong.</p>
          </section>
          {s.newBuyers.bills > 0 && <p style={{ margin: "16px 0" }}>
            <strong>{bills(s.newBuyers.bills)} came from buyers with no paid bill yet.</strong> {s.newBuyers.late} of them turned out late. There was nothing to go on, so treat a new buyer as unknown, not as safe.
          </p>}
        </>
      )}

      {p.recent.length > 0 && <>
        <h2 style={{ marginTop: 24 }}>Bill by bill</h2>
        <div className="sheet records">
          <table>
            <thead><tr><th>Bill</th><th>Due</th><th>{days(p.checkDays)} before</th><th>Expected</th><th>What happened</th><th>Result</th></tr></thead>
            <tbody>{p.recent.map((b) => {
              const warned = b.band !== "LOW";
              return <tr key={b.id}>
                <td data-label="Bill"><Link href={`/receivables/${b.id}`}>{b.number}</Link><div className="hint">{b.buyerName}</div></td>
                <td data-label="Due">{day(b.dueDate)}</td>
                <td data-label="Prediction"><BandStatus band={b.band} isNew={b.lastTimeDaysLate === null}/></td>
                <td data-label="Expected">{b.expectedDaysLate === null ? "New buyer, no estimate" : outcome(b.expectedDaysLate)}</td>
                <td data-label="What happened">{outcome(b.actualDaysLate)}</td>
                <td data-label="Result">{b.lastTimeDaysLate === null && !warned ? "No prediction" : warned === b.late ? "Right" : warned ? "False alarm" : "Missed"}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        {s.bills > p.recent.length && <p className="hint">The latest {p.recent.length} of {s.bills} bills.</p>}
      </>}

      <details style={{ marginTop: 16 }}><summary>How this is worked out</summary>
        <ul className="hint">
          <li>Each past bill is scored again as if it were {days(p.checkDays)} before its due date, using only payments, reminders and promises from before that day.</li>
          <li>Late means more than {days(p.graceDays)} after the due date, or still unpaid after that. You can change those days in <Link href="/settings">Settings</Link>.</li>
          <li>Bills whose due date has not passed are left out, because nobody knows yet.
            {p.left.paidBeforeCheck > 0 && ` So are ${bills(p.left.paidBeforeCheck)} already paid by the check day.`}
            {p.left.disputedOrWrittenOff > 0 && ` So are ${bills(p.left.disputedOrWrittenOff)} in dispute or written off.`}</li>
          <li>It uses today’s rules on old bills. Past results do not guarantee what a buyer does next.</li>
        </ul>
      </details>
    </>
  );
}
