import { getLabels } from "@/lib/lang";
import { rich } from "@/lib/rich";
import { Only } from "@/components/Only";
import Decide from "./Decide";
import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { BalanceChart } from "@/components/BalanceChart";
import { CashOk, CashPanel, day } from "@/components/owner";
import { inr } from "@/lib/format";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import type { CashView } from "@/lib/ownerTypes";

async function send(path: string, body: unknown, done: string) {
  const r = await ownerPost(path, body);
  revalidatePath("/", "layout");
  redirect(r.ok ? `/cash?ok=${done}` : `/cash?error=${encodeURIComponent(r.message ?? "Not saved. Try again.")}`);
}
async function saveBalance(fd: FormData) {
  "use server";
  await send("/api/owner/cash/balance", { balance: String(fd.get("balance") ?? "") }, "balance");
}
async function addPayment(fd: FormData) {
  "use server";
  const text = (k: string) => String(fd.get(k) ?? "");
  await send("/api/owner/cash/outgoings", { name: text("name"), amount: text("amount"), firstDue: text("firstDue"), repeats: text("repeats") }, "added");
}
async function changePayment(fd: FormData) {
  "use server";
  const what = fd.get("what") === "paid" ? "paid" : "remove";
  await send(`/api/owner/cash/outgoings/${Number(fd.get("id"))}/${what}`, {}, what);
}

const DONE: Record<string, string> = {
  balance: "Balance saved.",
  added: "Payment added.",
  paid: "Marked as paid, and taken off your balance.",
  remove: "Payment removed.",
};
const REPEATS = { once: "Once", weekly: "Every week", monthly: "Every month" } as const;

export default async function CashPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const { lang, t, say } = await getLabels();
  const sp = await searchParams;
  const v = await ownerGet<CashView>("/api/owner/cash");
  const f = v.forecast;
  const small = { padding: "4px 12px", fontSize: 14 };
  return (
    <Only may="cashWrite" locked>
      <div className="topbar">
        <div>
          <h1>{t("Cash ahead")}</h1>
          <p className="sub">{t("Will you have enough in the bank for your own payments? An estimate, not a promise.")}</p>
        </div>
      </div>
      {sp.error && <div className="banner critical" role="alert">{say(sp.error)}</div>}
      {sp.ok && DONE[sp.ok] && <div className="banner good" role="status">{say(DONE[sp.ok]!)}</div>}

      {f && f.level !== "ok" && <CashPanel f={f} lang={lang} />}
      {f && f.level === "ok" && v.outgoings.length > 0 && <CashOk f={f} lang={lang} />}
      {f && v.outgoings.length === 0 && (<div className="banner warning">{t("Add what you have to pay below. Until then we cannot tell whether your cash is enough.")}</div>)}

      {v.comparison && <Decide data={v.comparison}>
        <Only may="approve"><Link className="button ghost" href="/installments">{t("Installments")} →</Link></Only>
        <Only may="creditRead"><Link className="button ghost" href="/credit">{t("Check a new order")} →</Link></Only>
      </Decide>}

      {f?.call && (<section className="card" style={{ marginBottom: 16 }}>
          <h2>{f.call.buyers.length ? t("Collect these by {by}", { by: day(f.call.by, lang) }) : t("No due bill can cover this")}</h2>
          {f.call.buyers.length > 0 && (<div className="scroll-x">
              <table>
                <thead><tr><th>{t("Buyer")}</th><th className="num">{t("Due bills")}</th><th className="num">{t("Amount")}</th></tr></thead>
                <tbody>
                  {f.call.buyers.map((b) => (<tr key={b.buyerCode}>
                      <td><Link href={`/receivables?buyer=${encodeURIComponent(b.buyerCode)}`}>{b.buyerName}</Link></td>
                      <td className="num">{b.bills}</td>
                      <td className="num">{inr(b.amount)}</td>
                    </tr>))}
                </tbody>
              </table>
            </div>)}
          <p className="hint" style={{ margin: "8px 0 0" }}>{t("{early} Buyers who already promised a date are not listed.", { early: f.call.enough ? t("Together {total}: enough to stay above {keepAtLeast}. Largest buyers first, so you make the fewest calls.", { total: inr(f.call.total), keepAtLeast: inr(f.keepAtLeast) }) : t("Every due bill you can ask for by then adds up to {total}, which is not enough. Ask a supplier for a later date, or speak to your bank early.", { total: inr(f.call.total) }) })}</p>
        </section>)}

      <section className="grid two" style={{ marginBottom: 16 }}>
        <form action={saveBalance} className="card" style={{ display: "grid", gap: 10, alignContent: "start" }}>
          <h2>{t("1. Money in the bank now")}</h2>
          {v.balance && (<p style={{ margin: 0 }}>{t("You entered {amount} on {asOf}.{today}", { amount: inr(v.balance.amount), asOf: day(v.balance.asOf, lang), today: (f && f.startBalance !== v.balance.amount && ` ${t("With payments since then, about {startBalance} today.", { startBalance: inr(f.startBalance) })}`) || "" })}</p>)}
          {v.balance?.askAgain && <div className="banner warning" style={{ margin: 0 }}>{t("This is {age} days old. Enter today’s balance so the warning stays right.", { age: v.balance.age })}</div>}
          <label>{t("Total in your business accounts (₹)")}<input name="balance" required inputMode="decimal" maxLength={30} placeholder={t("e.g. {x}", { x: "3,50,000" })} style={{ display: "block", marginTop: 4, width: 200 }} />
          </label>
          <button type="submit" style={{ justifySelf: "start" }}>{t("Save balance")}</button>
          <p className="hint" style={{ margin: 0 }}>{t("You type it; Rinmukti does not connect to your bank. Payments you list for today count as not paid yet.")}</p>
        </form>

        <div className="card">
          <h2>{t("2. What you have to pay")}</h2>
          {v.outgoings.length === 0 ? (<p className="hint">{t("Add wages, rent, loan instalments, suppliers and GST. Without them the forecast looks better than it is.")}</p>) : (<div className="scroll-x">
              <table>
                <tbody>
                  {v.outgoings.map((o) => (<tr key={o.id}>
                      <td>{o.name}<div className="hint">{t("{repeats} · next {nextDue}", { repeats: say(REPEATS[o.repeats]), nextDue: day(o.nextDue, lang) })}</div></td>
                      <td className="num">{inr(o.amount)}</td>
                      <td>
                        <form action={changePayment} style={{ display: "flex", gap: 6, justifyContent: "end" }}>
                          <input type="hidden" name="id" value={o.id} />
                          <button name="what" value="paid" className="ghost" style={small} aria-label={t("{name}, {nextDue}: paid", { name: o.name, nextDue: day(o.nextDue, lang) })}>{t("Paid")}</button>
                          <button name="what" value="remove" className="ghost" style={small} aria-label={t("Remove {name}", { name: o.name })}>{t("Remove")}</button>
                        </form>
                      </td>
                    </tr>))}
                </tbody>
              </table>
            </div>)}
          <details open={v.outgoings.length === 0} style={{ marginTop: 10 }}>
            <summary>{t("Add a payment")}</summary>
            <form action={addPayment} style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "end", marginTop: 8 }}>
              <label>{t("For")}<input name="name" required maxLength={80} placeholder={t("Wages")} style={{ display: "block", marginTop: 4, width: 150 }} /></label>
              <label>{t("Amount (₹)")}<input name="amount" required inputMode="decimal" maxLength={30} placeholder="80,000" style={{ display: "block", marginTop: 4, width: 110 }} /></label>
              <label>{t("Next date")}<input name="firstDue" type="date" required style={{ display: "block", marginTop: 4 }} /></label>
              <label>{t("Repeats")}<select name="repeats" defaultValue="once" style={{ display: "block", marginTop: 4 }}>
                  {Object.entries(REPEATS).map(([k, item]) => <option key={k} value={k}>{say(item)}</option>)}
                </select>
              </label>
              <button type="submit">{t("Add")}</button>
            </form>
          </details>
        </div>
      </section>

      {f && (<section className="card">
          <h2>{t("Bank balance, next {n} weeks", { n: f.weeks.length })}</h2>
          <BalanceChart days={f.days} keepAtLeast={f.keepAtLeast} />
          <div className="scroll-x" style={{ marginTop: 12 }}>
            <table>
              <thead>
                <tr>
                  <th>{t("Week")}</th><th className="num">{t("Coming in")}</th><th className="num">{t("You pay")}</th>
                  <th className="num">{t("Balance after")}</th><th className="num">{t("If likely-late do not pay")}</th>
                </tr>
              </thead>
              <tbody>
                {f.weeks.map((w) => (<tr key={w.from}>
                    <td style={{ whiteSpace: "nowrap" }}>{day(w.from, lang)} – {day(w.to, lang)}</td>
                    <td className="num">{inr(w.comingIn)}</td>
                    <td className="num">{inr(w.goingOut)}</td>
                    <td className="num">{inr(w.endExpected)}</td>
                    <td className="num">{inr(w.endCareful)}</td>
                  </tr>))}
              </tbody>
            </table>
          </div>
          <p className="hint" style={{ marginTop: 8 }}>{rich(t("Dates come from each buyer’s past payments and promises.{trusted} {link}"), { trusted: (f.notCounted.bills > 0 && ` ${t("Not counted at all: {amount} on {bills} bills that are late, disputed or from new buyers, because no date for them can be trusted.", { amount: inr(f.notCounted.amount), bills: f.notCounted.bills })}`) || "", link: <Link href="/settings#collections">{t("Change the weeks shown or the amount to keep")}</Link> })}</p>
        </section>)}
    </Only>
  );
}
