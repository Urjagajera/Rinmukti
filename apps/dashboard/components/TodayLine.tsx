import { day } from "@/components/owner";
import { inr, inrWords } from "@/lib/format";
import type { OwnerOverview } from "@/lib/ownerTypes";

const PLOT = 150;

/**
 * Late money left of today (oldest furthest away), coming money right of it, on one scale.
 * Every bill is on one side only: past its due date it is late, whatever date it is expected.
 */
export function TodayLine({ o }: { o: OwnerOverview }) {
  const late = o.ageing.slice(1).reverse();
  const coming = o.expectedByWeek;
  const comingTotal = coming.reduce((s, w) => s + w.amount, 0);
  const later = Math.max(0, o.summary.outstanding - o.summary.overdue - comingTotal);
  const max = Math.max(1, ...late.map((b) => b.amount), ...coming.map((w) => w.amount));
  const bars = [
    ...late.map((b) => ({
      kind: "late" as const,
      label: b.bucket.replace(/ days late$/, "").replace("–", " to "),
      full: b.bucket,
      amount: b.amount,
      note: `${b.invoices} ${b.invoices === 1 ? "bill" : "bills"}`,
    })),
    ...coming.map((w, i) => ({
      kind: "come" as const,
      label: i === 0 ? "This week" : day(w.weekStart),
      full: i === 0 ? "Expected this week" : `Expected in the week from ${day(w.weekStart)}`,
      amount: w.amount,
      note: "",
    })),
  ];
  const cols = { gridTemplateColumns: `repeat(${late.length}, minmax(36px, 1fr)) 2px repeat(${coming.length}, minmax(36px, 1fr))` };
  const withLine = <T,>(cells: T[], line: T) => [...cells.slice(0, late.length), line, ...cells.slice(late.length)];

  return (
    <section aria-label="Late and coming money">
      <div className="sides">
        <div>
          <p>
            <i className="key late" aria-hidden /> Late
          </p>
          <strong>{inrWords(o.summary.overdue)}</strong>
        </div>
        <div className="right">
          <p>
            <i className="key come" aria-hidden /> Coming in {coming.length} {coming.length === 1 ? "week" : "weeks"}
          </p>
          <strong>{inrWords(comingTotal)}</strong>
        </div>
      </div>
      <div className="line-scroll">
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
                <span className="val">{b.amount > 0 ? inr(b.amount, { compact: true, digits: 1 }).replace("₹", "") : "0"}</span>
                <span className="bar" style={{ height: b.amount > 0 ? Math.max(3, Math.round((b.amount / max) * PLOT)) : 0 }} />
              </div>
            )),
            <div key="today" className="today">
              <span>Today, {day(o.asOf)}</span>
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
          <span>Days late</span>
          <span>Week from</span>
        </div>
      </div>
      <details>
        <summary>Show as table</summary>
        <table style={{ marginTop: 8 }}>
          <thead>
            <tr>
              <th>When</th>
              <th className="num">Bills</th>
              <th className="num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {bars.map((b) => (
              <tr key={b.full}>
                <td>{b.full}</td>
                <td className="num">{b.note ? parseInt(b.note) : "—"}</td>
                <td className="num">{inr(b.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      <p className="hint" style={{ marginTop: 8 }}>
        Coming money is an estimate from each buyer&apos;s past payments and promises. Late bills are never counted as coming.
        {later >= 1 && ` Another ${inr(later, { compact: true })} is not late yet but expected later, or has no date we can estimate.`}
      </p>
    </section>
  );
}
