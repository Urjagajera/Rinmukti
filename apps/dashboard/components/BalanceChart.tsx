"use client";

import { useState } from "react";
import { useLabels } from "@/components/LabelsProvider";
import { inr } from "@/lib/format";

const W = 720;
const H = 260;
const L = 64;
const R = 16;
const T = 14;
const B = 28;
const SERIES = [
  { key: "expected", name: "Buyers pay when expected", color: "var(--series-1)" },
  { key: "careful", name: "Likely-late buyers do not pay", color: "var(--series-2)" },
] as const;

const dayMonth = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

/** Round steps (1, 2, 5 x 10^n) that cover the range. */
function ticks(lo: number, hi: number): number[] {
  const raw = (hi - lo || 1) / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw)!;
  const out: number[] = [];
  for (let v = Math.floor(lo / step) * step; v < hi + step; v += step) out.push(v);
  return out;
}

/** Bank balance at the end of each day, two cases. The weekly table on the page has the same numbers. */
export function BalanceChart({ days, keepAtLeast, comparisonLabel }: { comparisonLabel?: string; days: Array<{ date: string; expected: number; careful: number }>; keepAtLeast: number }) {
  const { t, say } = useLabels();
  const [at, setAt] = useState<number | null>(null);
  const values = days.flatMap((d) => [d.expected, d.careful]);
  const ys = ticks(Math.min(0, keepAtLeast, ...values), Math.max(0, keepAtLeast, ...values));
  const lo = ys[0]!;
  const hi = ys.at(-1)!;
  const x = (i: number) => L + (i / Math.max(1, days.length - 1)) * (W - L - R);
  const y = (v: number) => T + ((hi - v) / (hi - lo)) * (H - T - B);
  const path = (key: "expected" | "careful") => days.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d[key]).toFixed(1)}`).join("");
  const same = days.every((d) => d.expected === d.careful);
  const series = SERIES.map(s => s.key === "careful" && comparisonLabel ? { ...s, name: comparisonLabel } : { ...s, name: say(s.name) });
  const shown = same ? series.slice(0, 1) : series;
  const every = Math.max(7, Math.ceil(days.length / 6 / 7) * 7);
  const move = (px: number, width: number) => {
    const i = Math.round((((px / width) * W - L) / (W - L - R)) * (days.length - 1));
    setAt(Math.max(0, Math.min(days.length - 1, i)));
  };
  const d = at === null ? null : days[at]!;

  return (
    <div style={{ position: "relative" }}>
      {!same && (
        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 13, color: "var(--text-2)", marginBottom: 6 }}>
          {shown.map((s) => (
            <span key={s.key} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <span aria-hidden style={{ width: 16, height: 2, background: s.color }} />
              {s.name}
            </span>
          ))}
        </div>
      )}
      <svg
        viewBox={`0 0 ${W} ${H}`} role="img" tabIndex={0} style={{ width: "100%", display: "block", touchAction: "pan-y" }}
        aria-label={t("Bank balance at the end of each day. Use the arrow keys to read a day.")}
        onPointerMove={(e) => { const b = e.currentTarget.getBoundingClientRect(); move(e.clientX - b.left, b.width); }}
        onPointerLeave={() => setAt(null)}
        onBlur={() => setAt(null)}
        onKeyDown={(e) => {
          const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
          if (!step) return;
          e.preventDefault();
          setAt((a) => Math.max(0, Math.min(days.length - 1, (a ?? -1) + step)));
        }}
      >
        {ys.map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke={v === 0 ? "var(--axis)" : "var(--grid)"} strokeWidth={1} />
            <text x={L - 8} y={y(v) + 4} textAnchor="end" fontSize={11} fill="var(--text-2)">{v === 0 ? "₹0" : inr(v, { compact: true }).replace(/\.0+(?= )/, "")}</text>
          </g>
        ))}
        {days.map((q, i) => i % every === 0 && (
          <text key={q.date} x={x(i)} y={H - 8} fontSize={11} fill="var(--text-2)" textAnchor={i === 0 ? "start" : "middle"}>{i === 0 ? t("Today") : say(dayMonth(q.date))}</text>
        ))}
        {keepAtLeast > 0 && (
          <g>
            <line x1={L} x2={W - R} y1={y(keepAtLeast)} y2={y(keepAtLeast)} stroke="var(--text-2)" strokeWidth={1.5} strokeDasharray="6 4" />
            <text x={W - R} y={y(keepAtLeast) - 5} textAnchor="end" fontSize={11} fill="var(--text-2)">{t("Keep at least {amount}", { amount: inr(keepAtLeast, { compact: true }) })}</text>
          </g>
        )}
        {[...shown].reverse().map((s) => (
          <path key={s.key} d={path(s.key)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {d && (
          <g>
            <line x1={x(at!)} x2={x(at!)} y1={T} y2={H - B} stroke="var(--axis)" strokeWidth={1} />
            {shown.map((s) => <circle key={s.key} cx={x(at!)} cy={y(d[s.key])} r={4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />)}
          </g>
        )}
      </svg>
      {d && (
        <div
          role="status"
          style={{
            position: "absolute", top: 30, pointerEvents: "none", background: "var(--surface)", border: "1px solid var(--axis)", borderRadius: 8,
            padding: "6px 10px", fontSize: 13, ...(at! > days.length / 2 ? { left: `${(L / W) * 100 + 1}%` } : { right: 8 }),
          }}
        >
          <div style={{ color: "var(--text-2)" }}>{t("{day}, end of day", { day: at === 0 ? t("Today") : dayMonth(d.date) })}</div>
          {shown.map((s) => (
            <div key={s.key} style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span aria-hidden style={{ width: 12, height: 2, background: s.color }} />
              <b>{inr(d[s.key])}</b> <span style={{ color: "var(--text-2)" }}>{s.name}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
