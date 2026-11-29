import { inr } from "@/lib/format";
import { SMA_LABEL } from "@/lib/types";

/** Status always carries an icon-dot AND a label, never colour alone. */
export function Status({ level, children }: { level: "good" | "warning" | "critical"; children: React.ReactNode }) {
  return (
    <span className={`status ${level}`}>
      <span className="dot" aria-hidden />
      {children}
    </span>
  );
}

export const confidenceLevel = (c: string): "good" | "warning" | "critical" =>
  c === "HIGH" ? "good" : c === "MEDIUM" ? "warning" : "critical";

/**
 * Overdue amount by RBI bucket. One series, so one colour (series slot 1); thin bars from a
 * shared baseline, value labelled at the bar end, native tooltip, and the same numbers as a table.
 */
export function AgeingBars({ rows }: { rows: Array<{ bucket: string; cases: number; overdue: number }> }) {
  const max = Math.max(1, ...rows.map((r) => r.overdue));
  const total = rows.reduce((s, r) => s + r.overdue, 0);
  return (
    <div>
      <div role="img" aria-label="Overdue amount by days-past-due bucket" style={{ display: "grid", gap: 10 }}>
        {rows.map((r) => {
          const w = (r.overdue / max) * 100;
          return (
            <div
              key={r.bucket}
              title={`${SMA_LABEL[r.bucket]}: ${inr(r.overdue)} across ${r.cases} cases`}
              style={{ display: "grid", gridTemplateColumns: "64px 1fr", alignItems: "center", gap: 10 }}
            >
              <span style={{ fontSize: 13, color: "var(--text-2)" }}>{SMA_LABEL[r.bucket]}</span>
              <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                <div
                  style={{
                    height: 14,
                    width: `${Math.max(w, r.overdue > 0 ? 1 : 0)}%`,
                    background: "var(--series-1)",
                    borderRadius: "0 4px 4px 0",
                    flex: "none",
                    maxWidth: "calc(100% - 130px)",
                  }}
                />
                <span style={{ fontSize: 13, whiteSpace: "nowrap" }}>
                  {inr(r.overdue, { compact: true })} <span style={{ color: "var(--muted)" }}>· {r.cases}</span>
                </span>
              </div>
            </div>
          );
        })}
      </div>
      <div style={{ marginLeft: 74, borderTop: "1px solid var(--axis)", marginTop: 6 }} />
      <details>
        <summary>Show as table</summary>
        <table style={{ marginTop: 8 }}>
          <thead>
            <tr>
              <th>Bucket</th>
              <th className="num">Cases</th>
              <th className="num">Overdue</th>
              <th className="num">Share</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.bucket}>
                <td>{SMA_LABEL[r.bucket]}</td>
                <td className="num">{r.cases}</td>
                <td className="num">{inr(r.overdue)}</td>
                <td className="num">{total ? `${((r.overdue / total) * 100).toFixed(1)}%` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

export function Tile({ label, value, note }: { label: string; value: string; note?: React.ReactNode }) {
  return (
    <div className="card tile">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {note && <div className="note">{note}</div>}
    </div>
  );
}
