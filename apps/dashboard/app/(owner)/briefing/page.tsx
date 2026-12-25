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

function Summary({ s, archive = false }: { s: DailySummary; archive?: boolean }) {
  const peak = Math.max(0.01, ...s.week.map((r) => r.amount));
  const tiles = [
    ["Received today", money(s.receivedToday), `Yesterday ${money(s.receivedYesterday)}`, "/activity"],
    ["Overdue", money(s.overdue), `Of ${money(s.outstanding)} outstanding`, "/receivables"],
    ["Active promises", money(s.promises.amount), `${s.promises.invoices} bills · still unpaid`, "/receivables"],
    ["Open tasks", String(s.openTasks), "Calls and decisions", "/tasks"],
  ];
  return (
    <div className={styles.stack}>
      <div className={styles.tiles}>
        {tiles.map(([label, value, note, path]) => {
          const content = (
            <>
              <span>{label}</span>
              <strong>{value}</strong>
              <small>{note}</small>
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
          <h3>Recorded receipts</h3>
          <p className="sub">From books and gateway · {money(s.received30)} over 30 days</p>
          <ul className={styles.chart}>
            {s.week.map((r) => (
              <li key={r.date}>
                <span>{date(r.date)}</span>
                <div aria-hidden="true">
                  <i style={{ width: `${(100 * r.amount) / peak}%` }} />
                </div>
                <strong>{money(r.amount)}</strong>
              </li>
            ))}
          </ul>
        </section>
        <section className={`card ${styles.focus}`}>
          <h3>Cash outlook</h3>
          <p>
            <strong>{money(s.expected)}</strong> expected over {s.expectedDays} days
          </p>
          {s.cash ? (
            <>
              <p>
                {s.cash.first
                  ? `Projected shortfall of ${money(s.cash.first.gap)} below your minimum on ${date(s.cash.first.date)}.`
                  : "No projected shortfall in the next 30 days."}{" "}
                Estimated closing balance {money(s.cash.end)}.
              </p>
              {s.cash.stale && <p className="hint">The opening balance may be out of date.</p>}
            </>
          ) : (
            <p>Opening balance missing. The 30-day cash forecast is unavailable.</p>
          )}
          {!archive && <Link href="/cash">Check cash forecast →</Link>}
          <hr />
          <h3>Needs review</h3>
          {[
            [`Open disputes · ${s.openDisputes}`, "/disputes"],
            [`Buyers with credit warnings · ${s.warnings}`, "/credit"],
            [`Promises in the last 30 days · ${s.promises.kept30Days} kept, ${s.promises.broken30Days} broken`, "/"],
          ].map(([label, path]) =>
            archive ? (
              <span key={path}>{label}</span>
            ) : (
              <Link key={path} href={path}>
                {label}
              </Link>
            ),
          )}
        </section>
      </div>
      <section className="card">
        <h3>Call priorities</h3>
        <p className="sub">
          Up to three buyers from the oldest eligible tasks. Check consent and timing before calling.
        </p>
        {!s.priorities.length && <p>No eligible call tasks in this summary.</p>}
        {s.priorities.map((t) => (
          <div className={styles.row} key={t.id}>
            <div>
              {archive ? (
                <strong>{t.buyer}</strong>
              ) : (
                <Link href={`/tasks#task-${t.id}`}>
                  <strong>{t.buyer}</strong>
                </Link>
              )}
              <div className="hint">
                {t.bill} · {t.missed ? `Missed promise ${date(t.missed)}` : `Due ${date(t.due)}`}
              </div>
            </div>
            <strong>{money(t.amount)}</strong>
          </div>
        ))}
      </section>
    </div>
  );
}
export default async function BriefingPage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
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
        <h1>Daily briefing</h1>
        <p className="sub">Private mock outbox · No messages go to buyers or external accounts.</p>
      </header>
      {saved === "error" && (
        <p role="alert" className="banner critical">
          Unable to save. Check your schedule and try again.
        </p>
      )}
      <section className={`card ${styles.controls}`}>
        <Only may="rulesWrite"><form action={schedule}>
          <label>
            <input type="checkbox" name="enabled" defaultChecked={settings.enabled} /> Generate daily
          </label>
          <label>
            Time (IST) <input type="time" name="time" required defaultValue={settings.time} />
          </label>
          <button className="ghost">Save schedule</button>
        </form></Only>
        {saved === "schedule" && <div role="status">Schedule saved.</div>}
        <div className="hint">
          {settings.enabled
            ? `Daily at ${settings.time} IST. ${!generatedToday && settings.time <= now ? "Today’s briefing is due on the next check." : "The API checks every minute."}`
            : "Automatic generation is off."}{" "}
          One saved briefing per day, including manual runs.
        </div>
      </section>
      <div className={styles.heading}>
        <div>
          <h2>Live preview</h2>
          <div className="hint">
            {date(preview.day)} · {now} IST
          </div>
        </div>
        {generatedToday ? (
          <a href="#outbox">View today’s saved briefing ↓</a>
        ) : (
          <Only may="cashWrite"><form action={generate}>
            <button>Save to mock outbox</button>
          </form></Only>
        )}
      </div>
      <Summary s={preview} />
      <section id="outbox" className={styles.history}>
        <h2>Mock outbox</h2>
        {saved === "created" && (
          <p className="banner good" role="status">
            Today’s briefing was saved.
          </p>
        )}
        {saved === "existing" && <p role="status">Today’s briefing was already saved.</p>}
        <p className="sub">
          {history.length
            ? "Showing up to 14 entries. Each keeps the figures recorded when it was saved."
            : "No saved briefings yet. Save the live preview or enable the schedule."}
        </p>
        {history.map((r) => (
          <details key={r.summary.day}>
            <summary>
              {when(r.generated)} IST · {r.origin === "manual" ? "Manual" : "Scheduled"} · {money(r.summary.overdue)}{" "}
              overdue
            </summary>
            <Summary s={r.summary} archive />
          </details>
        ))}
      </section>
    </div>
  );
}
