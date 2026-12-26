import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Only } from "@/components/Only";
import { day } from "@/components/owner";
import { inrExact, ist } from "@/lib/format";
import type { Key } from "@/lib/i18n";
import { getLabels } from "@/lib/lang";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import type { UsagePage } from "@/lib/ownerTypes";

const NAME: Record<UsagePage["plan"], Key> = { PILOT: "Free pilot", STARTER: "Starter", GROWTH: "Growth" };
const DONE: Record<string, Key> = { limits: "Saved.", plan: "Your choice is saved. Look at the next charge below.", paid: "Practice payment went through.", failed: "Practice payment failed." };

const say = (r: { ok: boolean; message?: string }, done: string) => { revalidatePath("/", "layout"); redirect(`/settings/usage?${r.ok ? `done=${done}` : `error=${encodeURIComponent(r.message ?? "Try again.")}`}`); };
const text = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const limit = (v: string) => (v === "" ? null : Number(v));

async function saveLimits(fd: FormData) { "use server"; say(await ownerPost("/api/owner/usage/limits", { callsOn: text(fd, "callsOn") === "on", calls: limit(text(fd, "calls")), emails: limit(text(fd, "emails")) }), "limits"); }
async function agree(fd: FormData) { "use server"; say(await ownerPost("/api/owner/usage/plan", { plan: text(fd, "plan"), price: Number(text(fd, "price")) }), "plan"); }
async function practise(fd: FormData) { "use server"; const result = text(fd, "result"); say(await ownerPost("/api/owner/usage/practice", { result }), result); }

export default async function UsagePageView({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const [u, { lang, t, say: words }, sp] = await Promise.all([ownerGet<UsagePage>("/api/owner/usage"), getLabels(), searchParams]);
  const count = (n: number) => n.toLocaleString("en-IN");
  const date = (iso: string) => day(iso, lang);
  const priceNow = u.plans.find((p) => p.id === u.plan)!.price;

  return <>
    <p className="crumb"><Link href="/settings">{t("Settings")}</Link> / {t("Plan and usage")}</p>
    <div className="topbar"><div><h1>{t("Plan and usage")}</h1><p className="sub">{t("What Rinmukti costs you and what it used this month. Your buyers' payments are separate and never appear here.")}</p></div></div>
    {sp.error && <div role="alert" className="banner critical">{words(sp.error)}</div>}
    {sp.done && DONE[sp.done] && <div role="status" className="banner good">{t(DONE[sp.done]!)}</div>}

    <section className="card">
      <div className="section-title"><h2>{t("Your next charge")}</h2><span className="status good"><span className="dot" aria-hidden/>{t(NAME[u.plan])}</span></div>
      <p className="usage-charge">{u.next ? <strong>{inrExact(u.next.amount)}</strong> : <strong>{t("None")}</strong>}{" "}
        {u.next ? t("on {date} for {plan}", { date: date(u.next.on), plan: t(NAME[u.next.plan]) }) : t("Nothing is charged to you.")}</p>
      {u.practice && u.next && <p className="hint">{t("Practice. No real money is taken.")}</p>}
      {u.pending && <p>{t("{plan} starts when this payment goes through. Until then nothing changes.", { plan: t(NAME[u.pending]) })}</p>}
      {u.failed && !u.pending && <p role="alert">{u.late ? t("The last payment did not go through. Your plan stays on for 7 days after {date}, then the free pilot limits apply.", { date: date(u.until!) }) : t("The last payment did not go through. Nothing was charged and your current plan has not changed.")}</p>}
      {u.ends && <p>{t("Your plan ends on {date} and does not renew. After that you are on the free pilot.", { date: date(u.until!) })}</p>}
      <p className="hint">{t("Whatever plan you are on, your bills, buyers, receipts, statements and downloads stay open to you.")}</p>
      {u.practice && u.next && <Only may="rulesWrite"><form action={practise} className="book-choice">
        <button type="submit" name="result" value="paid" className="ghost">{t("Practice: payment goes through")}</button>
        <button type="submit" name="result" value="failed" className="ghost">{t("Practice: payment fails")}</button></form></Only>}
    </section>

    <section className="card" style={{ marginTop: 16 }}>
      <h2>{t("Used since {date}", { date: date(u.month) })}</h2>
      <p className="hint">{t("Counts start again on {date}. When a limit is reached, calls and emails stop. There is never an extra charge.", { date: date(u.startsAgain) })}</p>
      <div className="usage">{([["calls", "Real phone calls", u.calls], ["emails", "Real emails", u.emails]] as const).map(([id, name, x]) => <div key={id}>
        <h3 id={`${id}-name`}>{t(name)}</h3>
        <p><strong>{t("{used} of {n}", { used: count(x.used + x.reserved), n: count(x.allowed) })}</strong>{x.allowed < x.included && <> · {t("your own limit, the plan includes {n}", { n: count(x.included) })}</>}</p>
        <progress aria-labelledby={`${id}-name`} max={Math.max(1, x.allowed)} value={Math.min(x.used + x.reserved, x.allowed)}/>
        {id === "calls" && !u.calls.on ? <p role="status">{t("Real calls are switched off")}</p> : x.used + x.reserved >= x.allowed && <p role="status">{t("Used up. Nothing more goes out this month.")}</p>}
      </div>)}</div>
      <details><summary>{t("How this is counted")}</summary><ul className="plain">
        <li>{t("{calls} calls and {emails} emails are on their way. They hold a place until the result is known.", { calls: count(u.calls.reserved), emails: count(u.emails.reserved) })}</li>
        <li>{t("{calls} calls were busy, not answered or failed, and {emails} emails were not sent. These are not counted.", { calls: count(u.calls.free), emails: count(u.emails.free) })}</li>
        <li>{t("If a result never arrives, it is counted, because the buyer may have been reached.")}</li>
        <li>{t("Codes emailed to buyers count as emails. Practice calls and practice messages do not count.")}</li></ul></details>
    </section>

    <Only may="rulesWrite"><section className="card" style={{ marginTop: 16 }}>
      <h2>{t("Your own limits")}</h2>
      <form action={saveLimits} className="account-form usage-limits">
        <label className="tick"><input type="checkbox" name="callsOn" defaultChecked={u.calls.on}/> {t("Allow real phone calls")}</label>
        <label>{t("Most calls in a month")}<input name="calls" type="number" min={0} max={100000} inputMode="numeric" defaultValue={u.calls.limit ?? ""} placeholder={String(u.calls.included)}/></label>
        <label>{t("Most emails in a month")}<input name="emails" type="number" min={0} max={100000} inputMode="numeric" defaultValue={u.emails.limit ?? ""} placeholder={String(u.emails.included)}/></label>
        <p className="hint">{t("Leave a box empty to use what the plan includes. Calls already planned are stopped too.")} <Link href="/settings">{t("Emails are switched on or off in Settings.")}</Link></p>
        <button type="submit">{t("Save limits")}</button></form>
    </section></Only>

    <h2 className="account-head">{t("Plans")}</h2>
    <p>{u.practice ? t("Planned prices, not on sale yet. This demo business can practise choosing one.") : t("Planned prices, not on sale yet. You are on the free pilot, and we will ask you before that changes.")}</p>
    <ul className="connections plans">{u.plans.map((p) => {
      const current = u.plan === p.id && !u.pending && !u.ends && (!u.next || u.next.plan === p.id);
      return <li key={p.id} className="card"><h3>{t(NAME[p.id])}</h3>
        <p><strong>{p.price ? t("{amount} a month", { amount: inrExact(p.price) }) : t("Free")}</strong></p>
        <p>{t("{calls} real calls and {emails} real emails a month", { calls: count(p.calls), emails: count(p.emails) })}</p>
        {current ? <p className="hint">{t("Your plan now")}</p> : u.practice && !(u.ends && !p.price) && <Only may="rulesWrite"><form action={agree} style={{ marginTop: 14 }}>
          <input type="hidden" name="plan" value={p.id}/><input type="hidden" name="price" value={p.price}/>
          <button type="submit" className="ghost">{!p.price ? t("End my plan") : u.plan === p.id ? t("Keep this plan") : t("Agree to {amount} a month", { amount: inrExact(p.price) })}</button>
          <p className="hint">{!p.price ? t("Ends when the paid month is over.") : p.price > priceNow ? t("Charged today, then each month until you end it.") : u.plan === p.id ? t("Charged each month until you end it.") : t("Starts when the paid month is over, then each month until you end it.")}</p></form></Only>}</li>;
    })}</ul>
    {u.events.length > 0 && <><h2 className="account-head">{t("Practice charges")}</h2><ul className="plain">{u.events.map((e) => <li key={e.at + e.kind}>{words(`${ist(e.at)} IST`)} · {t(NAME[e.plan])} · {inrExact(e.amount)} · {t(e.kind === "paid" ? "Paid" : "Payment failed")}</li>)}</ul></>}
  </>;
}
