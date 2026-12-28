import { Only } from "@/components/Only";
import Link from "next/link";
import { BandStatus, day, DueTag } from "@/components/owner";
import { LiveSearch } from "@/components/LiveSearch";
import { inr } from "@/lib/format";
import { localize, type Key } from "@/lib/i18n";
import { getLabels } from "@/lib/lang";
import { ownerGet } from "@/lib/ownerApi";
import { STATUS_LABEL, type Band, type Receivable, type ReceivablesSummary } from "@/lib/ownerTypes";

const UNPAID = ["open", "part_paid", "promise_to_pay", "disputed"];

const FILTERS = ["q", "status", "due", "from", "to"] as const;
type Search = Partial<Record<(typeof FILTERS)[number] | "band" | "buyer", string>>;
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

/** Drops anything a hand-edited address could break, so the page still opens. */
function cleanFilters(sp: Search) {
  const one = (k: (typeof FILTERS)[number]) => (typeof sp[k] === "string" ? sp[k].trim() : "");
  return {
    q: one("q").slice(0, 80),
    status: UNPAID.includes(one("status")) ? one("status") : "",
    due: ["overdue", "week"].includes(one("due")) ? one("due") : "",
    from: isDate(one("from")) ? one("from") : "",
    to: isDate(one("to")) ? one("to") : "",
  };
}

export default async function ReceivablesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const { lang, t } = await getLabels();
  const filters = cleanFilters(sp);
  const active = Object.entries(filters).filter(([, v]) => v);
  const band = (["HIGH", "MEDIUM", "LOW"] as const).find((b) => b === sp.band?.toUpperCase());
  const buyer = sp.buyer && /^[A-Za-z0-9_-]{1,30}$/.test(sp.buyer) ? sp.buyer.toUpperCase() : undefined;
  const q = new URLSearchParams(active);
  if (band) q.set("band", band);
  if (buyer) q.set("buyer", buyer);
  const { items, summary, matched } = await ownerGet<{ items: Receivable[]; summary: ReceivablesSummary; matched: { bills: number; outstanding: number } }>(
    `/api/owner/receivables${q.size ? `?${q}` : ""}`,
  );
  const latest = Math.max(1, ...items.map((i) => -i.daysToDue)); // the longest bar
  const without = (...drop: string[]) => {
    const p = new URLSearchParams([...q].filter(([k]) => !drop.includes(k)));
    return `/receivables${p.size ? `?${p}` : ""}`;
  };

  const tab = (label: Key, value: Band | undefined) => {
    const p = new URLSearchParams(q);
    if (value) p.set("band", value);
    else p.delete("band");
    return (
      <Link
        href={`/receivables${p.size ? `?${p}` : ""}`}
        className="choice"
        aria-current={value === band ? "page" : undefined}
      >
        {t(label)}
      </Link>
    );
  };

  return (
    <>
      <div className="topbar">
        <div>
          <h1>{t("Bills")}</h1>
          <p className="sub">
            <b>{matched.bills === 1 ? t("1 bill") : t("{n} bills", { n: matched.bills })}, {t("{amount} of {total} owed", { amount: inr(matched.outstanding), total: inr(summary.outstanding) })}</b>
            <br/>{t("Unpaid bills, most likely to be late first")}{matched.bills > items.length && `, ${t("first {n} listed", { n: items.length })}`}
            {buyer && (
              <>
                {" "}
                · {t("buyer {code}", { code: buyer })} <Link href={without("buyer")}>{t("show all buyers")}</Link>
              </>
            )}
          </p>
        </div>
        <Only may="bills"><Link className="button" href="/receivables/new">{t("Add bill")}</Link></Only>
      </div>
      <nav className="bands" aria-label={t("Will they pay late?")}>
        {tab("All", undefined)}
        {tab("Likely late", "HIGH")}
        {tab("Watch", "MEDIUM")}
        {tab("On track", "LOW")}
      </nav>

      <LiveSearch q={filters.q} className="filters" action="/receivables" role="search" aria-label={t("Filter bills")}>
        {band && <input type="hidden" name="band" value={band} />}
        {buyer && <input type="hidden" name="buyer" value={buyer} />}
        <label className="wide">{t("Bill or buyer")}
          <input type="search" name="q" defaultValue={filters.q} maxLength={80} placeholder={t("Bill number, name or code")} />
        </label>
        <details open={active.some(([k]) => k !== "q")}><summary>{t("More filters")}</summary><div>
        <label>{t("Due")}
          <select name="due" key={filters.due} defaultValue={filters.due}>
            <option value="">{t("Any time")}</option><option value="overdue">{t("Overdue")}</option><option value="week">{t("In the next 7 days")}</option>
          </select>
        </label>
        <label>{t("Status")}
          <select name="status" key={filters.status} defaultValue={filters.status}>
            <option value="">{t("Any status")}</option>
            {UNPAID.map((value) => <option key={value} value={value}>{t(STATUS_LABEL[value]!)}</option>)}
          </select>
        </label>
        <label>{t("Due from")}<input type="date" name="from" key={filters.from} defaultValue={filters.from} /></label>
        <label>{t("Due to")}<input type="date" name="to" key={filters.to} defaultValue={filters.to} /></label>
        </div></details>
        <button type="submit">{t("Apply")}</button>
        {active.length > 0 && <Link className="button ghost" href={without(...FILTERS)}>{t("Clear")}</Link>}
      </LiveSearch>

      <div className="sheet records receivables">
        <table>
          <thead>
            <tr>
              <th>{t("Bill")}</th>
              <th>{t("Buyer")}</th>
              <th className="num">{t("Owed")}</th>
              <th>{t("Due")}</th>
              <th>{t("Will they pay late?")}</th>
              <th>{t("Expected")}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.invoiceId}>
                <td data-label={t("Bill")}>
                  <Link href={`/receivables/${i.invoiceId}`}>{i.invoiceNumber}</Link>
                  <div><Link href={`/recovery?invoice=${i.invoiceId}`}>{t("Recovery file")}</Link></div>
                  <div className="hint">{i.promisedOn ? t("Promised by {date}", { date: day(i.promisedOn, lang) }) : STATUS_LABEL[i.status] ? t(STATUS_LABEL[i.status]!) : i.status}</div>
                </td>
                <td data-label={t("Buyer")}>
                  <Link href={`/buyers/${encodeURIComponent(i.buyerCode)}`}>{i.buyerName}</Link>
                  <div className="hint">{i.buyerCity}</div>
                </td>
                <td data-label={t("Owed")} className="num">{inr(i.outstanding)}</td>
                <td data-label={t("Due")} style={{ whiteSpace: "nowrap" }}>
                  {day(i.dueDate, lang)}
                  <div><DueTag daysToDue={i.daysToDue} lang={lang} /></div>
                  {i.daysToDue < 0 && <i className="how-late" aria-hidden style={{ width: `${Math.max(12, Math.round((-i.daysToDue / latest) * 100))}%` }} />}
                </td>
                <td data-label={t("Payment risk")}>
                  <BandStatus band={i.band} isNew={i.newBuyer} lang={lang} />
                  <span className="hint"> {t("score {n} / 100", { n: i.score.toFixed(0) })}</span>
                  <div className="hint" style={{ maxWidth: 400 }}>{i.reasons.slice(0, 3).map((r) => localize(r.text, lang)).join("; ")}</div>
                </td>
                <td data-label={t("Expected")} style={{ whiteSpace: "nowrap" }}>
                  {day(i.expectedPayDate, lang)}
                  <div className="hint">
                    {i.statutoryDueDate ? t("Legal limit {date}", { date: day(i.statutoryDueDate, lang) }) : t("No legal limit")}
                    {i.s43bhApplies && " *"}
                  </div>
                </td>
              </tr>
            ))}
            {items.length === 0 && (
              <tr>
                <td colSpan={6} className="hint">
                  {active.length || band || buyer ? <>{t("No unpaid bills match.")} <Link href="/receivables">{t("Show all bills")}</Link></> : t("No unpaid bills here.")}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="hint" style={{ marginTop: 12 }}>
        {t("Will they pay late?")} <Link href="/prediction">{t("How often is this right?")}</Link>
        <br />
        {t("Legal limit: the last day to pay under the MSMED Act (up to 45 days). After it the buyer owes interest.")}
        {items.some((i) => i.s43bhApplies) &&
          " " + t("* The buyer cannot claim this bill as a tax deduction until they pay it (s.37(2)(g), earlier 43B(h)).")}
      </p>
    </>
  );
}
