import Link from "next/link";
import { getLabels } from "@/lib/lang";
import { day } from "@/components/owner";
import type { PlanCash } from "../../../../../packages/db/src/planCash";
import type { PlanCase } from "../../../../../packages/core/src/planPreview";

/** Paise, without ".00" on whole rupees. */
const money = (n: number) => (n < 0 ? "−" : "") + "₹" + (Math.abs(n) / 100).toLocaleString("en-IN", { minimumFractionDigits: n % 100 ? 2 : 0 });

/** M73: what this plan does to the owner's cash. Shown only to someone who may decide on plans and see cash. */
export async function CashCheck({ id, d }: { id: number; d: PlanCash }) {
  const { lang, t } = await getLabels();
  if (!d.ready) return <div className="banner">
    {d.reason === "payments" ? t("Cash is compared for plans of two payments. Check these dates against Cash ahead yourself.")
      : d.reason === "too_far" ? t("The second payment is more than 90 days away, too far to compare with your cash.")
      : d.reason === "changed" ? t("The balance, buyer or dates changed since this request. Decline it and ask for a new one.")
      : t("Enter your bank balance to see what this plan does to your cash.")}
    {(d.reason === "payments" || d.reason === "no_balance") && <> <Link href="/cash">{t("Open Cash ahead")}</Link></>}
  </div>;

  const on = (iso: string) => day(iso, lang);
  const list = (names: string[]) => names.join(", ");
  const { offer, revised } = d;
  const [first, second] = revised?.split ?? d.asked;
  const rows: Array<[string, string, string, PlanCase]> = [
    [t("Buyer’s offer"), `${money(d.asked[0].paise)} · ${on(d.asked[0].date)}`, `${money(d.asked[1].paise)} · ${on(d.asked[1].date)}`, offer],
    ...(revised ? [[revised.suggested ? t("Suggested") : t("Your split"), `${money(first.paise)} · ${on(first.date)}`, `${money(second.paise)} · ${on(second.date)}`, revised.result] as [string, string, string, PlanCase]] : []),
    [t("If the first payment comes late"), t("Nothing"), `${money(first.paise + second.paise)} · ${on(second.date)}`, d.late],
    [t("Without any plan"), "", "", d.unchanged],
  ];
  return <section className="cash-check" aria-labelledby={`cash-${id}`}>
    <h3 id={`cash-${id}`}>{t("Can you wait for this money?")}</h3>
    {offer.gap === 0
      ? <p className="banner good">{t("Yes, if the buyer pays on these dates. Your lowest balance would be {lowest} on {date}, and you keep {keep}.", { lowest: money(offer.lowest), date: on(offer.lowestOn), keep: money(d.keep) })}</p>
      : <div className="banner critical">
          <p><strong>{offer.paying.length ? t("Not on these terms. You run short on {date}, when you pay {names}.", { date: on(offer.shortOn!), names: list(offer.paying) }) : t("Not on these terms. You run short on {date}.", { date: on(offer.shortOn!) })}</strong></p>
          <p>{offer.belowZero
            ? t("On {date} you would be {below} short of paying everything, and {gap} short of also keeping {keep}.", { date: on(offer.lowestOn), below: money(offer.belowZero), gap: money(offer.gap), keep: money(d.keep) })
            : t("On {date} you could still pay everything, but would be {gap} short of keeping {keep}.", { date: on(offer.lowestOn), gap: money(offer.gap), keep: money(d.keep) })}</p>
        </div>}
    {offer.gap > 0 && <p className="next"><strong>{t("Next:")}</strong> {
      d.verdict === "ask" ? t("Ask for {first} by {date1}. The other {second} can wait until {date2}.", { first: money(first.paise), date1: on(first.date), second: money(second.paise), date2: on(second.date) })
      : d.verdict === "more" ? t("Your split is not enough. The first payment must be at least {need}.", { need: money(d.need) })
      : d.verdict === "before" ? t("The shortage comes before the first payment, so a bigger first payment cannot fix it. Ask for an earlier date.")
      : d.verdict === "too_small" ? t("This bill alone cannot cover the shortage before the second payment. Collect from other buyers too, or move a payment.")
      : t("You run short even after this bill is paid in full. Changing the split cannot fix that.")}</p>}

    <div className="scroll-x" tabIndex={0} role="region" aria-label={t("Plans compared")}><table>
      <thead><tr><th scope="col">{t("Plan")}</th><th scope="col">{t("First payment")}</th><th scope="col">{t("Second payment")}</th><th scope="col" className="num">{t("Lowest balance")}</th><th scope="col" className="num">{t("Missing to keep {keep}", { keep: money(d.keep) })}</th></tr></thead>
      <tbody>{rows.map(([name, a, b, r]) => <tr key={name}><th scope="row">{name}</th>{a ? <><td>{a}</td><td>{b}</td></> : <td colSpan={2} className="hint">{t("As forecast now")}</td>}
        <td className="num">{money(r.lowest)}<br /><span className="hint">{on(r.lowestOn)}</span></td>
        <td className="num"><span className={`status ${r.gap ? "critical" : "good"}`}><span className="dot" aria-hidden />{r.gap ? money(r.gap) : t("Nothing")}</span></td></tr>)}</tbody>
    </table></div>

    <ul className="hint">
      <li>{t("A forecast until {date}, not a promise. Nothing here is saved or sent.", { date: on(d.until) })}</li>
      {d.oldBalance !== null && <li><strong>{t("Your bank balance is {n} days old.", { n: d.oldBalance })}</strong> <Link href="/cash">{t("Update it")}</Link></li>}
      {d.noOutgoings && <li><strong>{t("No salaries, rent or other payments are recorded, so a shortage may be missed.")}</strong> <Link href="/cash">{t("Add them")}</Link></li>}
      {d.sameDay.map((s) => <li key={s.date}>{t("On {date} the money comes in on the same day you pay {names}. It may clear too late.", { date: on(s.date), names: list(s.paying) })}</li>)}
      {d.others.total > 0 && <li>{d.others.likelyLate ? t("Counts {total} from other buyers by {date}, {late} of it from buyers likely to pay late.", { total: money(d.others.total), date: on(second.date), late: money(d.others.likelyLate) })
        : t("Counts {total} from other buyers by {date}.", { total: money(d.others.total), date: on(second.date) })}</li>}
    </ul>

    <details open={revised ? !revised.suggested : false}>
      <summary>{t("Try another split")}</summary>
      <form className="cash-split" action="/installments">
        <input type="hidden" name="check" value={id} />
        <label>{t("First payment (₹)")}<input name="first" inputMode="decimal" required maxLength={20} defaultValue={first.paise / 100} /></label>
        <label>{t("First date")}<input type="date" name="date1" required defaultValue={first.date} /></label>
        <label>{t("Second date, for the rest")}<input type="date" name="date2" required defaultValue={second.date} /></label>
        <button className="ghost" type="submit">{t("Compare")}</button>
      </form>
    </details>
  </section>;
}
