import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Only } from "@/components/Only";
import { day } from "@/components/owner";
import { inrExact, ist } from "@/lib/format";
import { LOCALE } from "@/lib/i18n";
import { getLabels } from "@/lib/lang";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import type { BriefingDesk, DailySummary } from "../../../../packages/db/src/briefing";
import css from "./briefing.module.css";

async function schedule(fd: FormData) {
  "use server";
  const r = await ownerPost("/api/owner/briefing/schedule", { time: fd.get("time"), enabled: fd.has("enabled") });
  revalidatePath("/");
  redirect(`/?briefing=${r.ok ? "schedule" : "error"}#briefing`);
}
async function generate() {
  "use server";
  const r = await ownerPost<{ result: string }>("/api/owner/briefing/generate", {});
  revalidatePath("/");
  redirect(`/?briefing=${r.ok ? r.data?.result : "error"}#briefing`);
}

/** The figures of that day, as they were saved. */
async function Saved({ s }: { s: DailySummary }) {
  const { lang, t } = await getLabels();
  const facts = [
    [t("Received that day"), inrExact(s.receivedToday)],
    [t("Overdue"), t("{amount} of {total} owed", { amount: inrExact(s.overdue), total: inrExact(s.outstanding) })],
    [t("Promised"), inrExact(s.promises.amount)],
    [t("Calls"), String(s.openTasks)],
    [t("Open disputes"), String(s.openDisputes)],
    [t("Cash forecast"), !s.cash ? t("No bank balance entered") : s.cash.first ? t("{gap} short on {date}", { gap: inrExact(s.cash.first.gap), date: day(s.cash.first.date, lang) }) : t("No shortage in 30 days")],
  ];
  return <>
    <dl className={css.facts}>{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {s.priorities.length > 0 && <p>{t("Call first")}: {s.priorities.map((p) => `${p.buyer} (${inrExact(p.amount)})`).join(", ")}</p>}
  </>;
}

/** The daily briefing: when it is saved, and the last 14. The figures of today are the page around it. */
export async function Briefing({ state }: { state: string }) {
  const { lang, t } = await getLabels();
  const { history, generatedToday, schedule: s } = await ownerGet<BriefingDesk>("/api/owner/briefing");
  return <section id="briefing" className={`card ${css.box}`}>
    <h2>{t("Daily briefing")}</h2>
    <p className="hint">{t("A copy of the day’s figures, saved once a day so you can look back. It is not sent to anyone.")}</p>
    {state === "error" && <p role="alert" className="banner critical">{t("That was not saved. Try again.")}</p>}
    {state === "schedule" && <p role="status" className="banner good">{t("Schedule saved.")}</p>}
    {state === "created" && <p role="status" className="banner good">{t("Today’s briefing was saved.")}</p>}
    {state === "existing" && <p role="status" className="banner">{t("Today’s briefing was already saved.")}</p>}
    <div className={css.controls}>
      <Only may="rulesWrite"><form action={schedule}>
        <label><input type="checkbox" name="enabled" defaultChecked={s.enabled}/> {t("Save one every day")}</label>
        <label>{t("Time (IST)")} <input type="time" name="time" required defaultValue={s.time}/></label>
        <button className="ghost">{t("Save schedule")}</button>
      </form></Only>
      {!generatedToday && <Only may="cashWrite"><form action={generate}><button>{t("Save today’s now")}</button></form></Only>}
    </div>
    {history.length === 0 ? <p>{t("No saved briefings yet.")}</p> : history.map((h, i) => <details key={h.summary.day} open={i === 0 && generatedToday}>
      <summary>{day(h.summary.day, lang)} · {t("saved {time} IST", { time: ist(String(h.generated), true, LOCALE[lang]) })}</summary>
      <Saved s={h.summary}/>
    </details>)}
  </section>;
}
