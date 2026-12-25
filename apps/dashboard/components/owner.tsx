import Link from "next/link";
import { Status } from "@/components/charts";
import { inr, inrWords } from "@/lib/format";
import { LOCALE, translator, type Lang } from "@/lib/i18n";
import { BAND_LABEL, type Band, type CashForecast, type ContactPolicy } from "@/lib/ownerTypes";

const BAND_LEVEL: Record<Band, "good" | "warning" | "critical"> = { HIGH: "critical", MEDIUM: "warning", LOW: "good" };

/** Late-payment risk: dot plus words, never colour alone. */
export function BandStatus({ band, isNew, lang = "en" }: { band: Band | null; /** Nothing paid yet: unknown, not safe. */ isNew?: boolean; lang?: Lang }) {
  const t = translator(lang);
  if (!band) return <span className="hint">{t("Nothing open")}</span>;
  if (isNew && band === "LOW") return <Status level="off">{t("New buyer")}</Status>;
  return <Status level={BAND_LEVEL[band]}>{t(BAND_LABEL[band])}</Status>;
}

/** "12 Jan" from an ISO date (IST calendar date, no time). */
export function day(iso: string | null, lang: Lang = "en") {
  if (!iso) return "—";
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString(LOCALE[lang], { day: "2-digit", month: "short", timeZone: "UTC" });
}

/** The cash warning and the calls that would fix it. */
export function CashPanel({ f, href, lang = "en" }: { f: CashForecast; href?: string; lang?: Lang }) {
  const t = translator(lang);
  const short = f.level === "short";
  const c = short ? f.expected : f.careful;
  const buyers = f.call?.buyers ?? [];
  const first = buyers.slice(0, 3).map((b) => b.buyerName).join(", ");
  const names = buyers.length > 3 ? t("{names} and {n} more", { names: first, n: buyers.length - 3 }) : first;
  const money = (n: number) => (lang === "en" ? inrWords(n) : inr(n, { compact: true }));
  const date = day(c.shortOn, lang);
  const keep = inr(f.keepAtLeast);
  return (
    <section className="panel" aria-label={t("Cash warning")}>
      <div>
        <h2>{f.keepAtLeast > 0
          ? t(short ? "Cash will fall below {keep} from {date}" : "Cash could fall below {keep} from {date}", { keep, date })
          : t(short ? "Cash will run short from {date}" : "Cash could run short from {date}", { date })}</h2>
        <p>
          {t(short ? "You need {amount} more by {date}." : "If likely-late buyers do not pay, you need {amount} more by {date}.", { amount: money(c.gap), date: day(c.lowestOn, lang) })}{" "}
          {buyers.length === 0 ? t("No due bill can cover this.")
            : t(f.call!.enough ? "Calling {names} can cover it: {amount} is due." : "Start with {names}: {amount} is due, but it will not be enough.", { names, amount: money(f.call!.total) })}
        </p>
      </div>
      {href && <Link className="button" href={href}>{t("See who to call")}</Link>}
    </section>
  );
}

/** Shown when neither case runs short. */
export function CashOk({ f, lang = "en" }: { f: CashForecast; lang?: Lang }) {
  const t = translator(lang);
  return (
    <div className="banner good">
      <Status level="good">{t("Enough cash.")}</Status>{" "}{t("You stay above {keep} until {date}, even if likely-late buyers do not pay. Lowest: {lowest} on {on}.", {
        keep: inr(f.keepAtLeast), date: day(f.until, lang), lowest: inr(f.careful.lowest), on: day(f.careful.lowestOn, lang),
      })}
    </div>
  );
}

export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

export const lateText = (days: number, lang: Lang = "en") => {
  const t = translator(lang);
  return days <= 0 ? t("Due today") : days === 1 ? t("1 day late") : t("{n} days late", { n: days });
};

/** Coral tag for a late bill, blue for one still to come. The words say the same thing. */
export function DueTag({ daysToDue, lang = "en" }: { daysToDue: number; lang?: Lang }) {
  const t = translator(lang);
  return daysToDue < 0 ? (
    <span className="late-tag">{lateText(-daysToDue, lang)}</span>
  ) : (
    <span className="come-tag">{daysToDue === 0 ? t("Due today") : daysToDue === 1 ? t("Due in 1 day") : t("Due in {n} days", { n: daysToDue })}</span>
  );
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
  valueLabel,
  showShare = true,
  lang = "en",
}: {
  lang?: Lang;
  label: string;
  rows: Array<{ name: string; amount: number; count?: number }>;
  countLabel?: string;
  format?: (n: number) => string;
  formatExact?: (n: number) => string;
  valueLabel?: string;
  showShare?: boolean;
}) {
  const t = translator(lang);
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
                  // 110px stay free for the value, so bars keep their true proportions on a narrow screen.
                  width: `calc((100% - 110px) * ${Math.max(r.amount / max, r.amount > 0 ? 0.01 : 0).toFixed(4)})`,
                  background: "var(--series-1)",
                  borderRadius: "0 4px 4px 0",
                  flex: "none",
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
        <summary>{t("Show as table")}</summary>
        <table style={{ marginTop: 8 }}>
          <thead>
            <tr>
              <th />
              {rows.some((r) => r.count !== undefined) && <th className="num">{countLabel ?? t("Count")}</th>}
              <th className="num">{valueLabel ?? t("Amount")}</th>
              {showShare && <th className="num">{t("Share")}</th>}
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

/** The same rules in the reader's language. */
export function contactRules(p: ContactPolicy, lang: Lang): string {
  // 6 January 2030 was a Sunday, so day 0 falls on it.
  const name = (d: number) => new Date(Date.UTC(2030, 0, 6 + d)).toLocaleDateString(LOCALE[lang], { weekday: "short", timeZone: "UTC" });
  const d = [...new Set(p.workingDays)].sort((a, b) => a - b);
  const run = d.length > 2 && d.every((x, i) => i === 0 || x === d[i - 1]! + 1);
  return translator(lang)("{start}–{end} IST, {days}, at most {perDay} a day and {perWeek} a week per buyer", {
    ...p.hours, ...p.capsPerBuyer, days: run ? `${name(d[0]!)}–${name(d.at(-1)!)}` : d.map(name).join(", "),
  });
}

/** The seller's contact rules in one line, for hints next to reminders. */
export function contactText(p: ContactPolicy): string {
  const perDay = p.capsPerBuyer.perDay === 1 ? "one message a day" : `${p.capsPerBuyer.perDay} messages a day`;
  return `${p.hours.start}–${p.hours.end} IST, ${daysText(p.workingDays)}, at most ${perDay} and ${p.capsPerBuyer.perWeek} a week per buyer`;
}
