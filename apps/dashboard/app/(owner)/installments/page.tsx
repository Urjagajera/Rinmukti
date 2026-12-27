import { getLabels } from "@/lib/lang";
import { Only } from "@/components/Only";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import { day } from "@/components/owner";
import Link from "next/link";
import { mayI } from "@/lib/me";
import { promiseNotes } from "@/lib/promiseWords";
import type { PlanCash } from "../../../../../packages/db/src/planCash";
import type { PromiseHistory } from "../../../../../packages/db/src/promiseHistory";
import { CashCheck } from "./CashCheck";

type Plan = {
  id: number;
  name: string;
  bill: string;
  status: string;
  total: number;
  note: string | null;
  missed: string | null;
  schedule: { date: string; paise: number; remaining: number }[];
  /** Only on requests waiting for an answer. */
  promises?: PromiseHistory;
};
const money = (n: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(n / 100);

async function review(form: FormData) {
  "use server";
  const id = Number(form.get("id"));
  const approve = form.get("decision") === "approve";
  const result = await ownerPost(`/api/owner/installments/${id}`, { approve, note: form.get("note") });
  revalidatePath("/", "layout");
  redirect(
    result.ok
      ? `/installments?saved=${id}`
      : `/installments?error=${encodeURIComponent(result.message ?? "Unable to review request.")}`,
  );
}
export default async function Installments({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string; check?: string; first?: string; date1?: string; date2?: string }>;
}) {
  const { lang, t, say } = await getLabels();
  const plans = await ownerGet<Plan[]>("/api/owner/installments");
  const sp = await searchParams;
  const { saved } = sp;
  const waiting = plans.filter((p) => p.status === "pending");
  const pending = waiting.length;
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
  return (
    <>
      <div className="topbar">
        <div>
          <h1>{t("Installments")}</h1>
          <p className="sub">{t("{pending} awaiting review · {n} active", { pending, n: plans.filter((p) => p.status === "active").length })}</p>
        </div>
      </div>
      {saved && (<div role="status" className="banner good">{t("Decision saved for request #{saved}. The buyer can see it on their payment page.", { saved })}</div>)}
      {error && (<div role="alert" className="banner critical">
          {say(error)}
        </div>)}
      {!plans.length && (<section className="card">
          <h2>{t("No requests yet")}</h2>
          <p>{t("Buyers can request a payment plan from the invoice link in their reminder.")}</p>
        </section>)}
      <div
        style={{
          display: "grid",
          gap: 16,
          gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,360px),1fr))",
          alignItems: "start",
        }}
      >
        {plans.map((p) => (<section key={p.id} id={`plan-${p.id}`} className="card" style={cash && p.id === checked?.id ? { gridColumn: "1 / -1" } : undefined}>
            <div className="sub">
              #{p.id} · {p.bill} · <strong>{say(p.status)}</strong>
            </div>
            <h2>{p.name}</h2>
            <p>{t("{total} in {n} payments", { total: money(p.total), n: p.schedule.length })}</p>
            {p.schedule.map((s) => (<div
                key={s.date}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: 10,
                  flexWrap: "wrap",
                  borderTop: "1px solid var(--ring)",
                  padding: "10px 0",
                }}
              >
                <span>{day(s.date, lang)}</span>
                <strong>{money(s.paise)}</strong>
                {p.status === "active" && <span>{s.remaining ? t("{remaining} left", { remaining: money(s.remaining) }) : t("Paid")}</span>}
              </div>))}
            {p.missed && <p>{t("Missed on {missed}. Check Calls for unpaid balances.", { missed: day(p.missed, lang) })}</p>}
            {p.note && <p style={{ overflowWrap: "anywhere" }}>{t("Your reply · {note}", { note: p.note })}</p>}
            {p.promises && <p>{p.promises.settled
              ? <><strong>{t("Promised dates kept in the last 90 days: {kept} of {n}.", { kept: p.promises.kept, n: p.promises.settled })}</strong> {promiseNotes(p.promises, t)}</>
              : t("No settled promises yet, so nothing shows whether this buyer keeps a date.")}</p>}
            {cash && p.id === checked?.id && <CashCheck id={p.id} d={cash} />}
            {p.status === "pending" && (<Only may="approve">
              {mayCash && p.id !== checked?.id && <p><Link href={`/installments?check=${p.id}#plan-${p.id}`}>{t("See what this does to your cash")}</Link></p>}
              {p.id === checked?.id && ask && <form action={review} className="plan-ask">
                <input type="hidden" name="id" value={p.id} />
                <label>{t("Message to the buyer, in their language")}<textarea name="note" rows={4} maxLength={300} required defaultValue={ask} key={ask} /></label>
                <p className="hint">{t("This declines the request. The buyer reads your message on their payment page, sends a new plan, and you approve it then.")}</p>
                <button name="decision" value="decline">{t("Decline and ask for this")}</button>
              </form>}
              <form action={review}>
                <input type="hidden" name="id" value={p.id} />
                <p className="sub">{t("Approval pauses reminders until a payment is missed. The invoice due date stays the same.")}</p>
                <label>{t("Reply to buyer (optional)")}<input
                    name="note"
                    maxLength={300}
                    style={{ width: "100%", margin: "6px 0 12px" }}
                    placeholder={t("Suggest revised dates if declining")}
                  />
                </label>
                <div style={{ display: "flex", gap: 10 }}>
                  <button className={p.id === checked?.id && ask ? "ghost" : undefined} name="decision" value="approve">{t("Approve plan")}</button>
                  <button className="ghost" name="decision" value="decline">{t("Decline")}</button>
                </div>
              </form></Only>)}
          </section>))}
      </div>
    </>
  );
}
