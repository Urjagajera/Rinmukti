import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { day } from "@/components/owner";
import { LiveSearch } from "@/components/LiveSearch";
import { istToday } from "@/lib/format";
import { getLabels } from "@/lib/lang";
import { mayI } from "@/lib/me";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import type { billsForPlan } from "../../../../../../packages/db/src/installments";
import css from "../installments.module.css";
import { money } from "../Timeline";
import { PlanForm } from "./PlanForm";

async function add(_: { error?: string }, form: FormData): Promise<{ error?: string }> {
  "use server";
  const agreed = form.get("agreed") === "on";
  const r = await ownerPost<{ id: number }>("/api/owner/installments", { invoice: Number(form.get("invoice")), agreed, dates: form.getAll("date").map(String), amounts: form.getAll("amount").map(String) });
  if (!r.ok) return { error: r.message ?? "Unable to save this plan." };
  revalidatePath("/", "layout");
  redirect(`/installments?saved=${r.data!.id}&did=${agreed ? "agreed" : "offered"}#plan-${r.data!.id}`);
}

/** First the bill, then its dates. */
export default async function NewPlan({ searchParams }: { searchParams: Promise<{ bill?: string; q?: string }> }) {
  if (!(await mayI("approve"))) redirect("/no-access");
  const { lang, t } = await getLabels();
  const sp = await searchParams;
  const id = typeof sp.bill === "string" && /^[1-9]\d{0,14}$/.test(sp.bill) ? sp.bill : "";
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 80) : "";
  const bills = await ownerGet<Awaited<ReturnType<typeof billsForPlan>>>(`/api/owner/installments/bills?${new URLSearchParams(id ? { id } : { q })}`);
  const bill = id ? bills[0] : undefined;
  return <>
    <div className="topbar"><div><h1>{t("Add installments")}</h1>
      <p className="sub">{bill ? t("{bill} of {buyer}: {amount} to split.", { bill: bill.bill, buyer: bill.buyer, amount: money(bill.paise) }) : t("Choose the bill the buyer will pay in parts.")}</p></div>
      <Link className="button ghost" href={bill ? "/installments/new" : "/installments"}>{bill ? t("Choose another bill") : t("Back to installments")}</Link></div>
    {bill ? <PlanForm key={bill.id} invoice={bill.id} total={bill.paise} today={istToday()} save={add}/> : <>
      {id && <div role="alert" className="banner warning">{t("This bill cannot get a plan now. It is paid, disputed, promised, or already has one.")}</div>}
      <LiveSearch q={q} className="filters" action="/installments/new" role="search" aria-label={t("Find a bill")}>
        <label className="wide">{t("Bill or buyer")}<input type="search" name="q" defaultValue={q} maxLength={80} autoFocus placeholder={t("Bill number, name or code")}/></label>
        <button type="submit">{t("Search")}</button>
      </LiveSearch>
      <section className="card">{!id && bills.length === 0 ? <p>{t("No unpaid bill matches. Bills that are disputed, promised or already in a plan are not listed.")}</p>
        : <ul className={css.bills}>{(id ? [] : bills).map((b) => <li key={b.id}><Link href={`/installments/new?bill=${b.id}`}>
          <span><strong>{b.buyer}</strong><br/><span className="hint">{b.bill} · {t("Due {date}", { date: day(b.due, lang) })}</span></span><strong>{money(b.paise)}</strong></Link></li>)}</ul>}
        {bills.length === 20 && <p className="hint">{t("Showing the 20 oldest. Search to find another.")}</p>}</section>
    </>}
  </>;
}
