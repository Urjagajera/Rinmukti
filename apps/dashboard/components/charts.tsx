/** Status always carries an icon-dot AND a label, never colour alone. */
export function Status({ level, children }: { level: "good" | "warning" | "critical" | "off"; children: React.ReactNode }) {
  return (
    <span className={`status ${level}`}>
      <span className="dot" aria-hidden />
      {children}
    </span>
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
