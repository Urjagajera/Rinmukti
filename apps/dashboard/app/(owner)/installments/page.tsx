import { LiveSearch } from "@/components/LiveSearch";
import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Only } from "@/components/Only";
import { day } from "@/components/owner";
import type { Key } from "@/lib/i18n";
import { getLabels } from "@/lib/lang";
import { mayI } from "@/lib/me";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import { promiseNotes } from "@/lib/promiseWords";
import type { listPlans } from "../../../../../packages/db/src/installments";
import type { PlanCash } from "../../../../../packages/db/src/planCash";
import type { PromiseHistory } from "../../../../../packages/db/src/promiseHistory";
import { CashCheck } from "./CashCheck";
import css from "./installments.module.css";
import { money, Timeline, type Step } from "./Timeline";

type Plan = Omit<Awaited<ReturnType<typeof listPlans>>[number], "schedule"> & {
  schedule: Step[];
  /** Only on requests waiting for the owner's answer. */
  promises?: PromiseHistory;
};

/** In the order they are shown: what needs the owner comes first. */
const GROUPS = { review: "Needs your answer", late: "Payment due", waiting: "Waiting for the buyer", active: "On time", completed: "Completed", ended: "Declined or cancelled" } as const satisfies Record<string, Key>;
type Group = keyof typeof GROUPS;
const ORDER = Object.keys(GROUPS) as Group[];
const PAGE = 10;

function group(p: Plan): Group {
  if (p.status === "pending") return p.proposedBy === "buyer" ? "review" : "waiting";
  if (p.status === "completed") return "completed";
  if (p.status === "declined" || p.status === "cancelled") return "ended";
  if (p.schedule.some((s) => s.state === "late")) return "late";
  return p.schedule.every((s) => s.state === "paid") ? "completed" : "active";
}

const DONE: Record<string, Key> = {
  approve: "Approved. The buyer sees the dates on their payment page, and reminders pause until a payment is missed.",
  decline: "Declined. The buyer sees your reply on their payment page and can ask again. Reminders continue.",
  offered: "Plan added. It starts when the buyer accepts it on their payment page. Until then reminders continue.",
  agreed: "Plan started. The dates are on your calendar, and reminders pause until a payment is missed.",
  cancel: "Plan cancelled. The bill is open again and its reminders continue.",
};

async function review(form: FormData) {
  "use server";
  const id = Number(form.get("id"));
  const did = String(form.get("decision"));
  const result = did === "cancel" ? await ownerPost(`/api/owner/installments/${id}/cancel`, {})
    : await ownerPost(`/api/owner/installments/${id}`, { approve: did === "approve", note: form.get("note") });
  revalidatePath("/", "layout");
  redirect(result.ok ? `/installments?saved=${id}&did=${did}#plan-${id}` : `/installments?error=${encodeURIComponent(result.message ?? "Unable to review request.")}`);
}

export default async function Installments({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { lang, t, say } = await getLabels();
  const plans = await ownerGet<Plan[]>("/api/owner/installments");
  const sp = await searchParams;
  const waiting = plans.filter((p) => group(p) === "review");
  // One plan is compared at a time: the one asked for, or the first that can be.
  const mayCash = (await mayI("approve")) && (await mayI("cashRead"));
  const checked = mayCash ? waiting.find((p) => String(p.id) === sp.check) ?? waiting.find((p) => p.schedule.length === 2) ?? waiting[0] : undefined;
  const compare = (own: string) => ownerGet<PlanCash | { refused: string }>(`/api/owner/installments/${checked!.id}/cash${own}`, (refused) => ({ refused }));
  const own = checked && String(checked.id) === sp.check && sp.first && sp.date1 && sp.date2 ? `?${new URLSearchParams({ first: sp.first, date1: sp.date1, date2: sp.date2 })}` : "";
  let result = checked && (await compare(own));
  const error = sp.error ?? (own && result && "refused" in result ? result.refused : undefined);
  if (own && result && "refused" in result) result = await compare("");
  const cash = result && !("refused" in result) ? result : null;
  const ask = cash?.ready ? cash.request : null;

  const text = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 80) : "");
  const [q, status] = [text(sp.q), ORDER.find((g) => g === sp.status)];
  const found = plans.filter((p) => [p.name, p.code, p.bill].some((s) => s.toLowerCase().includes(q.toLowerCase())));
  const counts = Map.groupBy(found, group);
  // The plan just decided stays on top, so the owner sees what happened to it.
  const list = found.filter((p) => !status || group(p) === status)
    .sort((a, b) => Number(String(b.id) === sp.saved) - Number(String(a.id) === sp.saved) || ORDER.indexOf(group(a)) - ORDER.indexOf(group(b)) || b.id - a.id);
  const show = Math.max(PAGE, Math.min(Number(sp.show) || 0, 1000));
  const link = (over: Record<string, string | undefined>) => {
    const p = new URLSearchParams(Object.entries({ q, status, ...over }).filter((e): e is [string, string] => Boolean(e[1])));
    return `/installments${p.size ? `?${p}` : ""}`;
  };

  /** What happened to this plan and what comes next, in one or two sentences. */
  const story = (p: Plan) => {
    const on = day(p.answeredOn, lang);
    const next = p.schedule.find((s) => s.remaining > 0);
    const began = p.proposedBy === "buyer" ? t("You approved this on {date}.", { date: on }) : p.answeredBy === "buyer" ? t("The buyer accepted this on {date}.", { date: on }) : t("You added this on {date} as already agreed.", { date: on });
    switch (p.status) {
      case "pending": return p.proposedBy === "buyer" ? t("The buyer asked for this on {date}. Reminders continue until you answer.", { date: day(p.requestedOn, lang) })
        : t("You offered this on {date}. The buyer answers on their payment page, which every reminder links to.", { date: day(p.requestedOn, lang) });
      case "active": return `${began} ${next ? t(next.state === "late" ? "{amount} was due on {date}." : "Next: {amount} on {date}.", { amount: money(next.remaining), date: day(next.date, lang) }) : ""}`;
      case "missed": return `${t("The payment of {date} was missed, so this plan stopped. Reminders and calls continue.", { date: day(p.missed, lang) })}`;
      case "completed": return `${began} ${t("All payments are in.")}`;
      case "declined": return p.answeredBy === "buyer" ? t("The buyer declined this on {date}. The bill stays open.", { date: on }) : t("You declined this on {date}. The bill stays open and the buyer can ask again.", { date: on });
      default: return t("This plan was cancelled. Payments already made still count.");
    }
  };

  return <>
    <div className="topbar">
      <div><h1>{t("Installments")}</h1><p className="sub">{t("Bills that buyers pay in parts, from the first date to the last.")}</p></div>
      <Only may="approve"><Link className="button" href="/installments/new">{t("Add installments")}</Link></Only>
    </div>
    {sp.did && DONE[sp.did] && <div role="status" className="banner good">{t(DONE[sp.did]!)}</div>}
    {error && <div role="alert" className="banner critical">{say(error)}</div>}
    {plans.length === 0 ? <section className="card"><h2>{t("No installments yet")}</h2>
      <p>{t("Add a plan for an unpaid bill, or wait for a buyer to ask for one from the link in their reminder.")}</p></section> : <>
      <LiveSearch q={q} className="filters" action="/installments" role="search" aria-label={t("Search installments")}>
        {status && <input type="hidden" name="status" value={status}/>}
        <label className="wide">{t("Bill or buyer")}<input type="search" name="q" defaultValue={q} maxLength={80} placeholder={t("Bill number, name or code")}/></label>
        <button type="submit">{t("Search")}</button>
        {q && <Link className="button ghost" href={link({ q: undefined })}>{t("Clear")}</Link>}
      </LiveSearch>
      <nav className="delivery-filters" aria-label={t("Status")}>
        <Link href={link({ status: undefined })} aria-current={status ? undefined : "page"}>{t("All")} <b>{found.length}</b></Link>
        {ORDER.filter((g) => counts.get(g) || g === status).map((g) => <Link key={g} href={link({ status: g })} aria-current={g === status ? "page" : undefined}>{t(GROUPS[g])} <b>{counts.get(g)?.length ?? 0}</b></Link>)}
      </nav>
      {list.length === 0 && <section className="card"><p>{t("No plan matches. Change the search or the status.")}</p></section>}
      <div className={css.grid}>{list.slice(0, show).map((p) => {
        const g = group(p);
        const compared = cash && p.id === checked?.id;
        const received = p.schedule.reduce((n, s) => n + s.paise - s.remaining, 0);
        const live = ["active", "missed", "completed"].includes(p.status);
        return <section key={p.id} id={`plan-${p.id}`} className={`card ${css.card} ${compared ? css.wide : ""}`}>
          <div className={css.head}>
            <div><h2>{p.name}</h2><Link className="hint" href={`/receivables/${p.invoice}`}>{p.bill}</Link></div>
            <span className={`${css.pill} ${g === "late" ? css.late : g === "active" || g === "completed" ? css.ok : ""}`}>{t(GROUPS[g])}</span>
          </div>
          <p><strong>{live ? t("{received} of {total} received", { received: money(received), total: money(p.total) }) : t("{total} in {n} payments", { total: money(p.total), n: p.schedule.length })}</strong></p>
          <Timeline start={live ? p.answeredOn ?? p.requestedOn : p.requestedOn} first={live ? "Start" : p.proposedBy === "buyer" ? "Asked" : "Offered"} steps={p.schedule} lang={lang} name={p.name}/>
          <p>{story(p)}</p>
          {p.note && <p>{t("Your reply · {note}", { note: p.note })}</p>}
          {p.promises && <p>{p.promises.settled
            ? <><strong>{t("Promised dates kept in the last 90 days: {kept} of {n}.", { kept: p.promises.kept, n: p.promises.settled })}</strong> {promiseNotes(p.promises, t)}</>
            : t("No settled promises yet, so nothing shows whether this buyer keeps a date.")}</p>}
          {compared && <CashCheck id={p.id} d={cash}/>}
          <Only may="approve">
            {g === "review" && <>
              {mayCash && !compared && <p><Link href={`/installments?check=${p.id}#plan-${p.id}`}>{t("See what this does to your cash")}</Link></p>}
              {compared && ask && <form action={review} className="plan-ask">
                <input type="hidden" name="id" value={p.id}/>
                <label>{t("Message to the buyer, in their language")}<textarea name="note" rows={4} maxLength={300} required defaultValue={ask} key={ask}/></label>
                <p className="hint">{t("This declines the request. The buyer reads your message on their payment page, sends a new plan, and you approve it then.")}</p>
                <button name="decision" value="decline">{t("Decline and ask for this")}</button>
              </form>}
              <form action={review} className={css.review}>
                <input type="hidden" name="id" value={p.id}/>
                <label>{t("Reply to buyer (optional)")}<input name="note" maxLength={300} placeholder={t("Suggest revised dates if declining")}/></label>
                <div className={css.actions}>
                  <button className={compared && ask ? "ghost" : undefined} name="decision" value="approve">{t("Approve plan")}</button>
                  <button className="ghost" name="decision" value="decline">{t("Decline")}</button>
                </div>
              </form>
            </>}
            {(p.status === "active" || g === "waiting") && <details><summary>{t("Cancel this plan")}</summary>
              <form action={review} className={css.review}><input type="hidden" name="id" value={p.id}/>
                <p className="hint">{t("The bill is open again and its reminders continue. Payments already made still count.")}</p>
                <div><button className="ghost danger" name="decision" value="cancel">{t("Yes, cancel this plan")}</button></div></form></details>}
            {p.status === "missed" && g === "late" && <p><Link href={`/installments/new?bill=${p.invoice}`}>{t("Add a new plan for this bill")}</Link></p>}
          </Only>
        </section>;
      })}</div>
      {list.length > show && <p><Link className="button ghost" href={link({ show: String(show + PAGE) })}>{t("Show more")}</Link></p>}
    </>}
  </>;
}
