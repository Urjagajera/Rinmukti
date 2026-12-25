import Link from "next/link";
import { inrExact, istToday } from "@/lib/format";
import { mayI } from "@/lib/me";
import { ownerGet } from "@/lib/ownerApi";
import type { OwnerBuyerRow } from "../../../../../packages/db/src/owner";
import type { BuyerStatement, Statements } from "../../../../../packages/db/src/statements";
import type { PaidHow } from "../../../../../packages/core/src/statement";

type Shared = Omit<Statements, "statements">;
type Summary = Omit<BuyerStatement, "entries" | "unpaid"> & { entries: number };

const HOW: Record<PaidHow, string> = {
  online: "Paid online", simulated: "Simulated online payment", cash: "Cash", bank: "Bank transfer or cheque", books: "Payment in your books", undated: "Received, date not recorded",
};
const rupees = (paise: number) => (paise < 0 ? `−${inrExact(-paise / 100)}` : inrExact(paise / 100));
const date = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
const isDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const plusDays = (iso: string, n: number) => new Date(Date.parse(iso) + n * 86_400_000).toISOString().slice(0, 10);

function periods(today: string) {
  const month = `${today.slice(0, 7)}-01`;
  const lastEnd = plusDays(month, -1);
  const year = Number(today.slice(0, 4)) - (today.slice(5) < "04-01" ? 1 : 0);
  return [
    { label: "This month", from: month, to: today },
    { label: "Last month", from: `${lastEnd.slice(0, 7)}-01`, to: lastEnd },
    { label: "This financial year", from: `${year}-04-01`, to: today },
    { label: "Last financial year", from: `${year - 1}-04-01`, to: `${year}-03-31` },
  ];
}

export default async function StatementsPage({ searchParams }: { searchParams: Promise<{ buyer?: string; from?: string; to?: string }> }) {
  const sp = await searchParams;
  const today = istToday();
  const presets = periods(today);
  const from = isDate(sp.from) ? sp.from : presets[0]!.from;
  const to = isDate(sp.to) ? sp.to : today;
  const buyer = typeof sp.buyer === "string" && /^[A-Za-z0-9_-]{1,30}$/.test(sp.buyer) ? sp.buyer.toUpperCase() : "";
  const wrong = from > to ? "The first date is after the last date." : to > today ? "Choose a last date up to today. A statement shows only what has happened." : null;
  const [{ buyers }, accounts] = await Promise.all([ownerGet<{ buyers: OwnerBuyerRow[] }>("/api/owner/buyers"), mayI("accounts")]);
  const link = (o: { buyer?: string; from?: string; to?: string }) => `/statements?${new URLSearchParams({ ...(buyer ? { buyer } : {}), from, to, ...o })}`;
  const file = (as: "pdf" | "csv") => `/statements/download?${new URLSearchParams({ ...(buyer ? { buyer } : {}), from, to, as })}`;
  const period = `from=${from}&to=${to}`;

  return <>
    <div className="topbar"><div><h1>Statements</h1>
      <p className="sub">What each buyer was billed, what they paid, and what is left. Downloading sends nothing to anyone.</p></div></div>

    <form className="filters" action="/statements" aria-label="Choose a statement">
      <label className="wide">Buyer
        <select name="buyer" key={buyer} defaultValue={buyer}>
          <option value="">{accounts ? "All buyers" : "Choose a buyer"}</option>
          {[...buyers].sort((a, b) => a.name.localeCompare(b.name)).map((b) => <option key={b.buyerCode} value={b.buyerCode}>{b.name} ({b.buyerCode})</option>)}
        </select>
      </label>
      <label>From<input type="date" name="from" key={from} defaultValue={from} max={today} required /></label>
      <label>To<input type="date" name="to" key={to} defaultValue={to} max={today} required /></label>
      <button type="submit">Show</button>
    </form>
    <nav className="delivery-filters" aria-label="Period">
      {presets.map((p) => <Link key={p.label} href={link(p)} aria-current={p.from === from && p.to === to ? "page" : undefined}>{p.label}</Link>)}
    </nav>

    {wrong ? <div role="alert" className="banner critical">{wrong}</div>
      : buyer ? <One data={await ownerGet<Shared & { statement: BuyerStatement }>(`/api/owner/buyers/${buyer}/statement?${period}`)} pdf={file("pdf")} csv={accounts ? file("csv") : null} />
        : accounts ? <All data={await ownerGet<Shared & { buyers: Summary[] }>(`/api/owner/statements?${period}`)} csv={file("csv")} open={(code) => link({ buyer: code })} />
          : <p>Choose a buyer to see their statement.</p>}
  </>;
}

function Demo({ on }: { on: boolean }) {
  return on && <div className="banner warning"><strong>Demo data.</strong> These bills and payments are made up. Every download says so.</div>;
}

function Balance({ s }: { s: { openingPaise: number; billedPaise: number; receivedPaise: number; closingPaise: number; from: string; to: string } }) {
  return <dl className="facts">
    <div><dt>Opening balance</dt><dd><b>{rupees(s.openingPaise)}</b><span>Before {date(s.from)}</span></dd></div>
    <div><dt>+ Billed</dt><dd><b>{rupees(s.billedPaise)}</b><span>In this period</span></dd></div>
    <div><dt>− Received</dt><dd><b>{rupees(s.receivedPaise)}</b><span>In this period</span></dd></div>
    <div><dt>= Closing balance</dt><dd><b>{rupees(s.closingPaise)}</b><span>{s.closingPaise < 0 ? "They have paid ahead" : `On ${date(s.to)}`}</span></dd></div>
  </dl>;
}

/** What the owner should know before trusting or sending the figures. None of it is on the buyer's copy. */
function Notes({ undatedPaise, notes, to }: { undatedPaise: number; notes: BuyerStatement["notes"]; to: string }) {
  return <>
    {undatedPaise > 0 && <div className="banner warning">{rupees(undatedPaise)} was marked as received in your books without a date. It is counted on the date of its bill, so older balances may differ from yours.</div>}
    {notes.laterBills > 0 && <div className="banner">{count(notes.laterBills, "bill")} for {rupees(notes.laterPaise)} dated after {date(to)} {notes.laterBills === 1 ? "is" : "are"} not included.</div>}
    {notes.writtenOffBills > 0 && <div className="banner">{count(notes.writtenOffBills, "written-off bill")} for {rupees(notes.writtenOffPaise)} {notes.writtenOffBills === 1 ? "is" : "are"} left out, with any money paid on {notes.writtenOffBills === 1 ? "it" : "them"}.</div>}
  </>;
}

function One({ data, pdf, csv }: { data: Shared & { statement: BuyerStatement }; pdf: string; csv: string | null }) {
  const s = data.statement;
  const live = s.to === data.today;
  const soon = s.unpaid.filter((b) => b.expectedOn && b.expectedOn >= data.today && b.expectedOn <= plusDays(data.today, 30)).reduce((n, b) => n + b.owedPaise, 0);
  return <>
    <div className="topbar" style={{ margin: "24px 0 12px" }}>
      <h2><Link href={`/buyers/${encodeURIComponent(s.buyer.code)}`}>{s.buyer.name}</Link></h2>
      <div className="quick"><a className="button" href={pdf} download>PDF for the buyer</a>{csv && <a className="button ghost" href={csv} download>CSV for the accountant</a>}</div>
    </div>
    <Demo on={data.demo} />
    <Balance s={s} />
    <Notes undatedPaise={s.undatedPaise} notes={s.notes} to={s.to} />
    <div className="sheet records"><table>
      <thead><tr><th>Date</th><th>Details</th><th className="num">Billed</th><th className="num">Received</th><th className="num">Balance</th></tr></thead>
      <tbody>
        {s.entries.map((e, n) => <tr key={n}>
          <td data-label="Date">{date(e.on)}</td>
          <td data-label="Details">{e.kind === "bill" ? "Bill " : `${HOW[e.how!]}${e.bills.length ? " for " : ""}`}
            {e.bills.map((b, i) => <span key={b.id}>{i > 0 && ", "}<Link href={`/receivables/${b.id}`}>{b.number}</Link></span>)}
            <div className="hint">{[e.dueOn && `Due ${date(e.dueOn)}`, e.reference && `Ref. ${e.reference}`, e.unusedPaise > 0 && `${rupees(e.unusedPaise)} not used on a bill`].filter(Boolean).join(" · ")}</div></td>
          <td data-label="Billed" className="num">{e.billedPaise ? rupees(e.billedPaise) : "—"}</td>
          <td data-label="Received" className="num">{e.receivedPaise ? rupees(e.receivedPaise) : "—"}</td>
          <td data-label="Balance" className="num">{rupees(e.balancePaise)}</td>
        </tr>)}
        {s.entries.length === 0 && <tr><td colSpan={5} className="hint">No bills or payments in this period.</td></tr>}
      </tbody>
    </table></div>
    {s.notes.undone.map((u, n) => <p key={n} className="hint">Not counted: {rupees(u.paise)} recorded for {date(u.on)}, undone on {date(u.undoneOn)}. Reason: {u.reason}</p>)}

    <h2 style={{ marginTop: 28 }}>Still owed on {date(s.to)}</h2>
    <dl className="facts">
      <div><dt>On bills</dt><dd><b>{rupees(s.owedPaise)}</b><span>{s.advancePaise > 0 ? `${rupees(s.advancePaise)} received is not used on these bills` : count(s.unpaid.length, "unpaid bill")}</span></dd></div>
      <div><dt>Overdue</dt><dd><b>{rupees(s.overduePaise)}</b><span>Past the due date</span></dd></div>
      <div><dt>Promised</dt><dd><b>{rupees(s.promisedPaise)}</b><span>The buyer gave a date. Not received</span></dd></div>
      {live && <div><dt>Estimated in 30 days</dt><dd><b>{rupees(soon)}</b><span>Our guess. Not received, and not on the buyer’s copy</span></dd></div>}
    </dl>
    {s.unpaid.length > 0 && <div className="sheet records"><table>
      <thead><tr><th>Bill</th><th>Due</th><th className="num">Owed</th><th>State</th>{live && <th>Expected</th>}</tr></thead>
      <tbody>{s.unpaid.map((b) => <tr key={b.id}>
        <td data-label="Bill"><Link href={`/receivables/${b.id}`}>{b.number}</Link></td>
        <td data-label="Due">{date(b.dueOn)}</td>
        <td data-label="Owed" className="num">{rupees(b.owedPaise)}</td>
        <td data-label="State">{[b.overdue ? "Overdue" : "Not overdue", b.disputed && "In dispute", b.promisedOn && `Promised by ${date(b.promisedOn)}`].filter(Boolean).join(" · ")}</td>
        {live && <td data-label="Expected">{b.expectedOn ? date(b.expectedOn) : "—"}</td>}
      </tr>)}</tbody>
    </table></div>}
  </>;
}

function All({ data, csv, open }: { data: Shared & { buyers: Summary[] }; csv: string; open: (code: string) => string }) {
  const sum = (f: (b: Summary) => number) => data.buyers.reduce((n, b) => n + f(b), 0);
  const total = { from: data.from, to: data.to, openingPaise: sum((b) => b.openingPaise), billedPaise: sum((b) => b.billedPaise), receivedPaise: sum((b) => b.receivedPaise), closingPaise: sum((b) => b.closingPaise) };
  const [owed, advance] = [sum((b) => b.owedPaise), sum((b) => b.advancePaise)];
  return <>
    <div className="topbar" style={{ margin: "24px 0 12px" }}><h2>All buyers</h2>
      <a className="button" href={csv} download>CSV for the accountant</a></div>
    <Demo on={data.demo} />
    <Balance s={total} />
    <p>{rupees(owed)} is still owed on bills, {rupees(sum((b) => b.overduePaise))} of it overdue.{advance > 0 && ` ${rupees(advance)} was received but is not used on these bills, so the closing balance is lower.`}
      {data.to === data.today && <> <Link href="/">Overview</Link> shows the same amount owed, plus any bills dated after today.</>}</p>
    <Notes undatedPaise={sum((b) => b.undatedPaise)} to={data.to} notes={{
      laterBills: sum((b) => b.notes.laterBills), laterPaise: sum((b) => b.notes.laterPaise), writtenOffBills: sum((b) => b.notes.writtenOffBills), writtenOffPaise: sum((b) => b.notes.writtenOffPaise), undone: [],
    }} />
    <div className="sheet records"><table>
      <thead><tr><th>Buyer</th><th className="num">Opening</th><th className="num">Billed</th><th className="num">Received</th><th className="num">Closing</th><th className="num">Overdue</th></tr></thead>
      <tbody>
        {data.buyers.map((b) => <tr key={b.buyer.code}>
          <td data-label="Buyer"><Link href={open(b.buyer.code)}>{b.buyer.name}</Link><div className="hint">{b.buyer.code} · {b.entries === 1 ? "1 entry" : `${b.entries} entries`}</div></td>
          <td data-label="Opening" className="num">{rupees(b.openingPaise)}</td>
          <td data-label="Billed" className="num">{rupees(b.billedPaise)}</td>
          <td data-label="Received" className="num">{rupees(b.receivedPaise)}</td>
          <td data-label="Closing" className="num"><b>{rupees(b.closingPaise)}</b></td>
          <td data-label="Overdue" className="num">{rupees(b.overduePaise)}</td>
        </tr>)}
        {data.buyers.length === 0 && <tr><td colSpan={6} className="hint">No bills or payments yet. <Link href="/upload">Upload your bills</Link> first.</td></tr>}
      </tbody>
    </table></div>
  </>;
}
