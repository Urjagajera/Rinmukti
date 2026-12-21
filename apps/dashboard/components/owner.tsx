import { Status } from "@/components/charts";
import { inr } from "@/lib/format";
import { BAND_LABEL, type Band, type CashForecast, type ContactPolicy } from "@/lib/ownerTypes";

const BAND_LEVEL: Record<Band, "good" | "warning" | "critical"> = { HIGH: "critical", MEDIUM: "warning", LOW: "good" };

/** Late-payment risk: dot plus words, never colour alone. */
export function BandStatus({ band }: { band: Band | null }) {
  if (!band) return <span className="hint">Nothing open</span>;
  return <Status level={BAND_LEVEL[band]}>{BAND_LABEL[band]}</Status>;
}

/** "12 Jan" from an ISO date (IST calendar date, no time). */
export function day(iso: string | null) {
  if (!iso) return "—";
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", timeZone: "UTC" });
}

/** The cash warning in one sentence: when, how much, and in which case. */
export function CashHeadline({ f, children }: { f: CashForecast; children?: React.ReactNode }) {
  const c = f.level === "short" ? f.expected : f.careful;
  const below = f.keepAtLeast > 0 ? `below the ${inr(f.keepAtLeast)} you want to keep` : "below zero";
  const when = c.shortOn === f.today ? "today" : `on ${day(c.shortOn)}`;
  return (
    <div className={`banner ${f.level === "short" ? "critical" : f.level === "at_risk" ? "warning" : "good"}`}>
      <Status level={f.level === "short" ? "critical" : f.level === "at_risk" ? "warning" : "good"}>
        {f.level === "short" ? "Cash runs short." : f.level === "at_risk" ? "Cash could run short." : "Enough cash."}
      </Status>{" "}
      {f.level === "ok"
        ? `You stay above ${inr(f.keepAtLeast)} until ${day(f.until)}, even if likely-late buyers do not pay. Lowest: ${inr(f.careful.lowest)} on ${day(f.careful.lowestOn)}.`
        : `${f.level === "at_risk" ? "If likely-late buyers do not pay, your" : "Your"} balance goes ${below} ${when}. You need ${inr(c.gap)} more by ${day(c.lowestOn)}.`}{" "}
      {children}
    </div>
  );
}

export function dueText(daysToDue: number) {
  if (daysToDue > 0) return `due in ${daysToDue} d`;
  if (daysToDue === 0) return "due today";
  return `${-daysToDue} d late`;
}

/**
 * One series of amounts as thin horizontal bars from a shared baseline (one colour, value at the
 * bar end, native tooltip), with the same numbers as a table under "Show as table".
 */
export function AmountBars({
  label,
  rows,
  countLabel,
  format = (n: number) => inr(n, { compact: true }),
  formatExact = (n: number) => inr(n),
  valueLabel = "Amount",
  showShare = true,
}: {
  label: string;
  rows: Array<{ name: string; amount: number; count?: number }>;
  countLabel?: string;
  format?: (n: number) => string;
  formatExact?: (n: number) => string;
  valueLabel?: string;
  showShare?: boolean;
}) {
  const max = Math.max(1, ...rows.map((r) => r.amount));
  const total = rows.reduce((s, r) => s + r.amount, 0);
  return (
    <div>
      <div role="img" aria-label={label} style={{ display: "grid", gap: 10 }}>
        {rows.map((r) => (
          <div
            key={r.name}
            title={`${r.name}: ${formatExact(r.amount)}${r.count !== undefined ? ` across ${r.count} ${countLabel ?? ""}` : ""}`}
            style={{ display: "grid", gridTemplateColumns: "120px 1fr", alignItems: "center", gap: 10 }}
          >
            <span style={{ fontSize: 13, color: "var(--text-2)" }}>{r.name}</span>
            <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
              <div
                style={{
                  height: 14,
                  width: `${Math.max((r.amount / max) * 100, r.amount > 0 ? 1 : 0)}%`,
                  background: "var(--series-1)",
                  borderRadius: "0 4px 4px 0",
                  flex: "none",
                  maxWidth: "calc(100% - 110px)",
                }}
              />
              <span style={{ fontSize: 13, whiteSpace: "nowrap" }}>
                {format(r.amount)}
                {r.count !== undefined && <span style={{ color: "var(--muted)" }}> · {r.count}</span>}
              </span>
            </div>
          </div>
        ))}
      </div>
      <div style={{ marginLeft: 130, borderTop: "1px solid var(--axis)", marginTop: 6 }} />
      <details>
        <summary>Show as table</summary>
        <table style={{ marginTop: 8 }}>
          <thead>
            <tr>
              <th />
              {rows.some((r) => r.count !== undefined) && <th className="num">{countLabel ?? "Count"}</th>}
              <th className="num">{valueLabel}</th>
              {showShare && <th className="num">Share</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name}>
                <td>{r.name}</td>
                {r.count !== undefined && <td className="num">{r.count}</td>}
                <td className="num">{formatExact(r.amount)}</td>
                {showShare && <td className="num">{total ? `${((r.amount / total) * 100).toFixed(1)}%` : "—"}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Working days as text: [1..6] -> "Mon–Sat", [1, 3, 5] -> "Mon, Wed, Fri". */
export function daysText(days: number[]): string {
  const d = [...new Set(days)].sort((a, b) => a - b);
  if (d.length === 7) return "every day";
  const run = d.length > 2 && d.every((x, i) => i === 0 || x === d[i - 1]! + 1);
  return run ? `${WEEKDAYS[d[0]!]}–${WEEKDAYS[d.at(-1)!]}` : d.map((x) => WEEKDAYS[x]).join(", ");
}

/** The seller's contact rules in one line, for hints next to reminders. */
export function contactText(p: ContactPolicy): string {
  const perDay = p.capsPerBuyer.perDay === 1 ? "one message a day" : `${p.capsPerBuyer.perDay} messages a day`;
  return `${p.hours.start}–${p.hours.end} IST, ${daysText(p.workingDays)}, at most ${perDay} and ${p.capsPerBuyer.perWeek} a week per buyer`;
}
