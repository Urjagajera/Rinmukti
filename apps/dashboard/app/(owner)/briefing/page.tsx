import { getLabels } from "@/lib/lang";
import { rich } from "@/lib/rich";
import { Only } from "@/components/Only";
import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import type { BriefingDesk, DailySummary } from "../../../../../packages/db/src/briefing";
import styles from "./briefing.module.css";

async function schedule(fd: FormData) {
  "use server";
  const r = await ownerPost("/api/owner/briefing/schedule", { time: fd.get("time"), enabled: fd.has("enabled") });
  revalidatePath("/briefing");
  redirect(r.ok ? "/briefing?saved=schedule" : "/briefing?saved=error");
}
async function generate() {
  "use server";
  const r = await ownerPost<{ result: string }>("/api/owner/briefing/generate", {});
  revalidatePath("/briefing");
  redirect("/briefing?saved=" + (r.ok ? r.data?.result : "error") + "#outbox");
}
const money = (n: number) =>
  n.toLocaleString("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: Number.isInteger(n) ? 0 : 2 });
const date = (iso: string) =>
  new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
const when = (at: Date | string) =>
  new Date(at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

async function Summary({ s, archive = false }: { s: DailySummary; archive?: boolean }) {
  const { t, say } = await getLabels();
  const peak = Math.max(0.01, ...s.week.map((r) => r.amount));
  const tiles = [
    ["Received today", money(s.receivedToday), t("Yesterday {x}", { x: money(s.receivedYesterday) }), "/activity"],
    ["Overdue", money(s.overdue), t("Of {x} outstanding", { x: money(s.outstanding) }), "/receivables"],
    ["Active promises", money(s.promises.amount), t("{n} bills · still unpaid", { n: s.promises.invoices }), "/receivables"],
    ["Open tasks", String(s.openTasks), "Calls and decisions", "/tasks"],
  ];
  return (
    <div className={styles.stack}>
      <div className={styles.tiles}>
        {tiles.map(([label, value, note, path]) => {
          const content = (
            <>
              <span>{say(label!)}</span>
              <strong>{value}</strong>
              <small>{say(note!)}</small>
            </>
          );
          return archive ? (
            <div key={label}>{content}</div>
          ) : (
            <Link key={label} href={path}>
              {content}
            </Link>
          );
        })}
      </div>
      <div className={styles.columns}>
        <section className="card">
          <h3>{t("Recorded receipts")}</h3>
          <p className="sub">{t("From books and gateway · {received30} over 30 days", { received30: money(s.received30) })}</p>
          <ul className={styles.chart}>
            {s.week.map((r) => (<li key={r.date}>
                <span>{say(date(r.date))}</span>
                <div aria-hidden="true">
                  <i style={{ width: `${(100 * r.amount) / peak}%` }} />
                </div>
                <strong>{money(r.amount)}</strong>
              </li>))}
          </ul>
        </section>
        <section className={`card ${styles.focus}`}>
          <h3>{t("Cash outlook")}</h3>
          <p>{rich(t("{link} expected over {expectedDays} days"), { link: <strong>{money(s.expected)}</strong>, expectedDays: s.expectedDays })}</p>
          {s.cash ? (<>
              <p>{t("{days} Estimated closing balance {end}.", { days: s.cash.first ? t("Projected shortfall of {gap} below your minimum on {date}.", { gap: money(s.cash.first.gap), date: date(s.cash.first.date) }) : t("No projected shortfall in the next 30 days."), end: money(s.cash.end) })}</p>
              {s.cash.stale && <p className="hint">{t("The opening balance may be out of date.")}</p>}
            </>) : (<p>{t("Opening balance missing. The 30-day cash forecast is unavailable.")}</p>)}
          {!archive && <Link href="/cash">{t("Check cash forecast →")}</Link>}
          <hr />
          <h3>{t("Needs review")}</h3>
          {[
            [t("Open disputes · {n}", { n: s.openDisputes }), "/disputes"],
            [t("Buyers with credit warnings · {n}", { n: s.warnings }), "/credit"],
            [t("Promises in the last 30 days · {kept} kept, {broken} broken", { kept: s.promises.kept30Days, broken: s.promises.broken30Days }), "/"],
          ].map(([label, path]) => archive ? (<span key={path}>{say(label!)}</span>) : (<Link key={path} href={path}>
                {say(label!)}
              </Link>))}
        </section>
      </div>
      <section className="card">
        <h3>{t("Call priorities")}</h3>
        <p className="sub">{t("Up to three buyers from the oldest eligible tasks. Check consent and timing before calling.")}</p>
        {!s.priorities.length && <p>{t("No eligible call tasks in this summary.")}</p>}
        {s.priorities.map((item) => (<div className={styles.row} key={item.id}>
            <div>
              {archive ? (<strong>{item.buyer}</strong>) : (<Link href={`/tasks#task-${item.id}`}>
                  <strong>{item.buyer}</strong>
                </Link>)}
              <div className="hint">
                {item.bill} · {item.missed ? t("Missed promise {missed}", { missed: date(item.missed) }) : t("Due {due}", { due: date(item.due) })}
              </div>
            </div>
            <strong>{money(item.amount)}</strong>
          </div>))}
      </section>
    </div>
  );
}
export default async function BriefingPage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  const { t, say } = await getLabels();
  const { saved } = await searchParams;
  const {
    preview,
    history,
    generatedToday,
    schedule: settings,
    now,
  } = await ownerGet<BriefingDesk>("/api/owner/briefing");
  return (
    <div className={styles.stack}>
      <header>
        <h1>{t("Daily briefing")}</h1>
        <p className="sub">{t("Private mock outbox · No messages go to buyers or external accounts.")}</p>
      </header>
      {saved === "error" && (<p role="alert" className="banner critical">{t("Unable to save. Check your schedule and try again.")}</p>)}
      <section className={`card ${styles.controls}`}>
        <Only may="rulesWrite"><form action={schedule}>
          <label>
            <input type="checkbox" name="enabled" defaultChecked={settings.enabled} />{" "}{t("Generate daily")}</label>
          <label>{t("Time (IST)")}{" "}<input type="time" name="time" required defaultValue={settings.time} />
          </label>
          <button className="ghost">{t("Save schedule")}</button>
        </form></Only>
        {saved === "schedule" && <div role="status">{t("Schedule saved.")}</div>}
        <div className="hint">{t("{off} One saved briefing per day, including manual runs.", { off: settings.enabled ? t(!generatedToday && settings.time <= now ? "Daily at {time} IST. Today’s briefing is due on the next check." : "Daily at {time} IST. The API checks every minute.", { time: settings.time }) : t("Automatic generation is off.") })}</div>
      </section>
      <div className={styles.heading}>
        <div>
          <h2>{t("Live preview")}</h2>
          <div className="hint">
            {say(date(preview.day))} · {now} IST
          </div>
        </div>
        {generatedToday ? (<a href="#outbox">{t("View today’s saved briefing ↓")}</a>) : (<Only may="cashWrite"><form action={generate}>
            <button>{t("Save to mock outbox")}</button>
          </form></Only>)}
      </div>
      <Summary s={preview} />
      <section id="outbox" className={styles.history}>
        <h2>{t("Mock outbox")}</h2>
        {saved === "created" && (<p className="banner good" role="status">{t("Today’s briefing was saved.")}</p>)}
        {saved === "existing" && <p role="status">{t("Today’s briefing was already saved.")}</p>}
        <p className="sub">
          {history.length ? t("Showing up to 14 entries. Each keeps the figures recorded when it was saved.") : t("No saved briefings yet. Save the live preview or enable the schedule.")}
        </p>
        {history.map((r) => (<details key={r.summary.day}>
            <summary>{t(r.origin === "manual" ? "{generated} IST · Manual · {overdue} overdue" : "{generated} IST · Scheduled · {overdue} overdue", { generated: when(r.generated), overdue: money(r.summary.overdue) })}</summary>
            <Summary s={r.summary} archive />
          </details>))}
      </section>
    </div>
  );
}
