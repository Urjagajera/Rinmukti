import Link from "next/link";
import { BandStatus, day, DueTag } from "@/components/owner";
import { inr } from "@/lib/format";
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
  const without = (...drop: string[]) => {
    const p = new URLSearchParams([...q].filter(([k]) => !drop.includes(k)));
    return `/receivables${p.size ? `?${p}` : ""}`;
  };

  const tab = (label: string, value: Band | undefined) => {
    const p = new URLSearchParams(q);
    if (value) p.set("band", value);
    else p.delete("band");
    return (
      <Link
        href={`/receivables${p.size ? `?${p}` : ""}`}
        className="choice"
        aria-current={value === band ? "page" : undefined}
      >
        {label}
      </Link>
    );
  };

  return (
    <>
      <div className="topbar">
        <div>
          <h1>Bills</h1>
          <p className="sub">
            Unpaid bills, most likely to be late first · {matched.bills} {matched.bills === 1 ? "bill" : "bills"}, {inr(matched.outstanding)} of {inr(summary.outstanding)} owed
            {matched.bills > items.length && ` · first ${items.length} listed`}
            {buyer && (
              <>
                {" "}
                · buyer {buyer} <Link href={without("buyer")}>show all buyers</Link>
              </>
            )}
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {tab("All", undefined)}
          {tab("Likely late", "HIGH")}
          {tab("Watch", "MEDIUM")}
          {tab("On track", "LOW")}
          <Link className="button" href="/receivables/new">Add bill</Link>
        </div>
      </div>

      <form className="filters" action="/receivables" role="search" aria-label="Filter bills">
        {band && <input type="hidden" name="band" value={band} />}
        {buyer && <input type="hidden" name="buyer" value={buyer} />}
        <label className="wide">Bill or buyer
          <input type="search" name="q" key={filters.q} defaultValue={filters.q} maxLength={80} placeholder="Bill number, name or code" />
        </label>
        <label>Due
          <select name="due" key={filters.due} defaultValue={filters.due}>
            <option value="">Any time</option><option value="overdue">Overdue</option><option value="week">In the next 7 days</option>
          </select>
        </label>
        <label>Status
          <select name="status" key={filters.status} defaultValue={filters.status}>
            <option value="">Any status</option>
            {UNPAID.map((value) => <option key={value} value={value}>{STATUS_LABEL[value]}</option>)}
          </select>
        </label>
        <label>Due from<input type="date" name="from" key={filters.from} defaultValue={filters.from} /></label>
        <label>Due to<input type="date" name="to" key={filters.to} defaultValue={filters.to} /></label>
        <button type="submit">Apply</button>
        {active.length > 0 && <Link className="button ghost" href={without(...FILTERS)}>Clear</Link>}
      </form>

      <div className="sheet records receivables">
        <table>
          <thead>
            <tr>
              <th>Bill</th>
              <th>Buyer</th>
              <th className="num">Owed</th>
              <th>Due</th>
              <th>Will they pay late?</th>
              <th>Expected</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.invoiceId}>
                <td data-label="Bill">
                  <Link href={`/receivables/${i.invoiceId}`}>{i.invoiceNumber}</Link>
                  <div><Link href={`/recovery?invoice=${i.invoiceId}`}>Recovery file</Link></div>
                  <div className="hint">{i.promisedOn ? `Promised by ${day(i.promisedOn)}` : (STATUS_LABEL[i.status] ?? i.status)}</div>
                </td>
                <td data-label="Buyer">
                  <Link href={`/buyers/${encodeURIComponent(i.buyerCode)}`}>{i.buyerName}</Link>
                  <div className="hint">{i.buyerCity}</div>
                </td>
                <td data-label="Owed" className="num">{inr(i.outstanding)}</td>
                <td data-label="Due" style={{ whiteSpace: "nowrap" }}>
                  {day(i.dueDate)}
                  <div><DueTag daysToDue={i.daysToDue} /></div>
                </td>
                <td data-label="Payment risk">
                  <BandStatus band={i.band} />
                  <span className="hint"> score {i.score.toFixed(0)} / 100</span>
                  <div className="hint" style={{ maxWidth: 400 }}>{i.reasons.slice(0, 3).map((r) => r.text).join("; ")}</div>
                </td>
                <td data-label="Expected" style={{ whiteSpace: "nowrap" }}>
                  {day(i.expectedPayDate)}
                  <div className="hint">
                    {i.statutoryDueDate ? `Legal limit ${day(i.statutoryDueDate)}` : "No legal limit"}
                    {i.s43bhApplies && " *"}
                  </div>
                </td>
              </tr>
            ))}
            {items.length === 0 && (
              <tr>
                <td colSpan={6} className="hint">
                  {active.length || band || buyer ? <>No unpaid bills match. <Link href="/receivables">Show all bills</Link></> : "No unpaid bills here."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="hint" style={{ marginTop: 12 }}>
        Legal limit: the last day to pay under the MSMED Act (up to 45 days). After it the buyer owes interest.
        {items.some((i) => i.s43bhApplies) &&
          " * The buyer cannot claim this bill as a tax deduction until they pay it (s.37(2)(g), earlier 43B(h))."}
      </p>
    </>
  );
}
