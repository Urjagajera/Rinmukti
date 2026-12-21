import { Status } from "@/components/charts";
import { AmountBars, day } from "@/components/owner";
import { inr, pct } from "@/lib/format";
import { ownerGet } from "@/lib/ownerApi";
import type { CashCycle } from "@/lib/ownerTypes";

const monthName = (iso: string, last: boolean) =>
  last ? "Today" : new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" });

const daysText = (n: number | null) => (n === null ? "—" : `${n.toFixed(1)} days`);

export default async function CashCyclePage() {
  const cc = await ownerGet<CashCycle>("/api/owner/cash-cycle");
  const enough = cc.since.invoicesPaid >= cc.minComparable;
  const change =
    enough && cc.before.avgDaysLate !== null && cc.since.avgDaysLate !== null ? cc.before.avgDaysLate - cc.since.avgDaysLate : null;

  return (
    <>
      <div className="topbar">
        <div>
          <h1>Cash cycle</h1>
          <p className="sub">Are you getting paid faster? Measured only from your invoices and the payments recorded here.</p>
        </div>
      </div>

      <section className="grid two">
        <div className="card">
          <h2>Days to get paid (DSO), month by month</h2>
          <AmountBars
            label="Days sales outstanding at each month end"
            valueLabel="DSO"
            showShare={false}
            format={(n) => `${n.toFixed(0)} d`}
            formatExact={(n) => `${n.toFixed(1)} days`}
            rows={cc.dsoByMonth.map((m, i) => ({ name: monthName(m.asOf, i === cc.dsoByMonth.length - 1), amount: m.dso }))}
          />
          <p className="hint" style={{ marginTop: 12 }}>
            What buyers owed at each month end ÷ sales in the {cc.dsoPeriodDays} days before × {cc.dsoPeriodDays}. Lower is better.
          </p>
        </div>

        <div className="card scroll-x">
          <h2>Before and since reminders</h2>
          {cc.remindersStartedOn === null ? (
            <p className="hint">No reminder has gone out yet. This comparison starts with the first one.</p>
          ) : (
            <>
              <table>
                <thead>
                  <tr>
                    <th />
                    <th className="num">{cc.beforeWindowDays} days before</th>
                    <th className="num">Since {day(cc.remindersStartedOn)}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Invoices paid</td>
                    <td className="num">{cc.before.invoicesPaid}</td>
                    <td className="num">{cc.since.invoicesPaid}</td>
                  </tr>
                  <tr>
                    <td>Average days paid after due date</td>
                    <td className="num">{daysText(cc.before.avgDaysLate)}</td>
                    <td className="num">{daysText(cc.since.avgDaysLate)}</td>
                  </tr>
                  <tr>
                    <td>Paid on time (within {cc.graceDays} days of due)</td>
                    <td className="num">{pct(cc.before.paidOnTimeShare)}</td>
                    <td className="num">{pct(cc.since.paidOnTimeShare)}</td>
                  </tr>
                  <tr>
                    <td>Paid through the reminder link</td>
                    <td className="num">—</td>
                    <td className="num">
                      {cc.viaReminderLink.payments} · {inr(cc.viaReminderLink.amount)}
                    </td>
                  </tr>
                </tbody>
              </table>
              <p style={{ marginTop: 12 }}>
                {change === null ? (
                  <Status level="warning">
                    {`Too early to compare: ${cc.since.invoicesPaid} of ${cc.minComparable} paid invoices needed since reminders started.`}
                  </Status>
                ) : change > 0 ? (
                  <Status level="good">{`Buyers pay ${change.toFixed(1)} days sooner than before.`}</Status>
                ) : (
                  <Status level="critical">{`No improvement yet: buyers pay ${(-change).toFixed(1)} days later than before.`}</Status>
                )}
              </p>
              <p className="hint">
                A simple before/after view, not proof of cause: seasons, new buyers and your own follow-up calls also change it.
              </p>
            </>
          )}
        </div>
      </section>
    </>
  );
}
