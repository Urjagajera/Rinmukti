import { getLabels } from "@/lib/lang";
import { rich } from "@/lib/rich";
import Link from "next/link";
import { inrExact, istToday } from "@/lib/format";
import { Find } from "@/components/Find";
import { Picker } from "@/components/Picker";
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
  const { t, say } = await getLabels();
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
  const pick = (statement: React.ReactNode) => <>
    {accounts && <p><Link href={`/statements?from=${from}&to=${to}`}>← {t("All buyers")}</Link></p>}
    <Picker label={t("Search buyer or code")} current={buyer} items={[...buyers].sort((a, b) => a.name.localeCompare(b.name)).map((b) => ({
      id: b.buyerCode, href: link({ buyer: b.buyerCode }), name: b.name, lines: [b.buyerCode, t("{amount} owed", { amount: inrExact(b.outstanding) })],
    }))}>{statement}</Picker>
  </>;
  const period = `from=${from}&to=${to}`;

  return <>
    <div className="topbar"><div><h1>{t("Statements")}</h1>
      <p className="sub">{t("What each buyer was billed, what they paid, and what is left. Downloading sends nothing to anyone.")}</p></div></div>

    <form className="filters" action="/statements" aria-label={t("Choose a statement")}>
      {buyer && <input type="hidden" name="buyer" value={buyer}/>}
      <label>{t("From")}<input type="date" name="from" key={from} defaultValue={from} max={today} required /></label>
      <label>{t("To")}<input type="date" name="to" key={to} defaultValue={to} max={today} required /></label>
      <button type="submit">{t("Show")}</button>
    </form>
    <nav className="delivery-filters" aria-label={t("Period")}>
      {presets.map((p) => <Link key={p.label} href={link(p)} aria-current={p.from === from && p.to === to ? "page" : undefined}>{say(p.label)}</Link>)}
    </nav>

    {wrong ? <div role="alert" className="banner critical">{say(wrong)}</div> : buyer ? pick(<One data={await ownerGet<Shared & { statement: BuyerStatement }>(`/api/owner/buyers/${buyer}/statement?${period}`)} pdf={file("pdf")} csv={accounts ? file("csv") : null} />) : accounts ? <All data={await ownerGet<Shared & { buyers: Summary[] }>(`/api/owner/statements?${period}`)} csv={file("csv")} open={(code) => link({ buyer: code })} /> : pick(<p>{t("Choose a buyer to see their statement.")}</p>)}
  </>;
}

async function Demo({ on }: { on: boolean }) {
  const { t } = await getLabels();
  return on && <div className="banner warning">{rich(t("{link} These bills and payments are made up. Every download says so."), { link: <strong>{t("Demo data.")}</strong> })}</div>;
}

async function Balance({ s }: { s: { openingPaise: number; billedPaise: number; receivedPaise: number; closingPaise: number; from: string; to: string } }) {
  const { t } = await getLabels();
  return <dl className="facts">
    <div><dt>{t("Opening balance")}</dt><dd><b>{rupees(s.openingPaise)}</b><span>{t("Before {from}", { from: date(s.from) })}</span></dd></div>
    <div><dt>{t("+ Billed")}</dt><dd><b>{rupees(s.billedPaise)}</b><span>{t("In this period")}</span></dd></div>
    <div><dt>{t("− Received")}</dt><dd><b>{rupees(s.receivedPaise)}</b><span>{t("In this period")}</span></dd></div>
    <div><dt>{t("= Closing balance")}</dt><dd><b>{rupees(s.closingPaise)}</b><span>{s.closingPaise < 0 ? t("They have paid ahead") : t("On {to}", { to: date(s.to) })}</span></dd></div>
  </dl>;
}

/** What the owner should know before trusting or sending the figures. None of it is on the buyer's copy. */
async function Notes({ undatedPaise, notes, to }: { undatedPaise: number; notes: BuyerStatement["notes"]; to: string }) {
  const { t, say } = await getLabels();
  return <>
    {undatedPaise > 0 && <div className="banner warning">{t("{undatedPaise} was marked as received in your books without a date. It is counted on the date of its bill, so older balances may differ from yours.", { undatedPaise: rupees(undatedPaise) })}</div>}
    {notes.laterBills > 0 && <div className="banner">{t(notes.laterBills === 1 ? "{bill} for {laterPaise} dated after {to} is not included." : "{bill} for {laterPaise} dated after {to} are not included.", { bill: say(count(notes.laterBills, "bill")), laterPaise: rupees(notes.laterPaise), to: date(to) })}</div>}
    {notes.writtenOffBills > 0 && <div className="banner">{t(notes.writtenOffBills === 1 ? "{bill} for {x} is left out, with any money paid on it." : "{bill} for {x} are left out, with any money paid on them.", { bill: say(count(notes.writtenOffBills, "written-off bill")), x: rupees(notes.writtenOffPaise) })}</div>}
  </>;
}

async function One({ data, pdf, csv }: { data: Shared & { statement: BuyerStatement }; pdf: string; csv: string | null }) {
  const { t, say } = await getLabels();
  const s = data.statement;
  const live = s.to === data.today;
  const soon = s.unpaid.filter((b) => b.expectedOn && b.expectedOn >= data.today && b.expectedOn <= plusDays(data.today, 30)).reduce((n, b) => n + b.owedPaise, 0);
  return <>
    <div className="topbar" style={{ margin: "24px 0 12px" }}>
      <h2><Link href={`/buyers/${encodeURIComponent(s.buyer.code)}`}>{s.buyer.name}</Link></h2>
      <div className="quick"><a className="button" href={pdf} download>{t("PDF for the buyer")}</a>{csv && <a className="button ghost" href={csv} download>{t("CSV for the accountant")}</a>}</div>
    </div>
    <Demo on={data.demo} />
    <Balance s={s} />
    <Notes undatedPaise={s.undatedPaise} notes={s.notes} to={s.to} />
    <div className="sheet records"><table>
      <thead><tr><th>{t("Date")}</th><th>{t("Details")}</th><th className="num">{t("Billed")}</th><th className="num">{t("Received")}</th><th className="num">{t("Balance")}</th></tr></thead>
      <tbody>
        {s.entries.map((e, n) => <tr key={n}>
          <td data-label={t("Date")}>{say(date(e.on))}</td>
          <td data-label={t("Details")}>{e.kind === "bill" ? t("Bill") : (e.bills.length ? t("{how} for", { how: say(HOW[e.how!]) }) : say(HOW[e.how!]))}{" "}
            {e.bills.map((b, i) => <span key={b.id}>{i > 0 && ", "}<Link href={`/receivables/${b.id}`}>{b.number}</Link></span>)}
            <div className="hint">{[e.dueOn && t("Due {dueOn}", { dueOn: date(e.dueOn) }), e.reference && t("Ref. {reference}", { reference: e.reference }), e.unusedPaise > 0 && t("{unusedPaise} not used on a bill", { unusedPaise: rupees(e.unusedPaise) })].filter(Boolean).join(" · ")}</div></td>
          <td data-label={t("Billed")} className="num">{e.billedPaise ? rupees(e.billedPaise) : "—"}</td>
          <td data-label={t("Received")} className="num">{e.receivedPaise ? rupees(e.receivedPaise) : "—"}</td>
          <td data-label={t("Balance")} className="num">{rupees(e.balancePaise)}</td>
        </tr>)}
        {s.entries.length === 0 && <tr><td colSpan={5} className="hint">{t("No bills or payments in this period.")}</td></tr>}
      </tbody>
    </table></div>
    {s.notes.undone.map((u, n) => <p key={n} className="hint">{t("Not counted: {paise} recorded for {on}, undone on {undoneOn}. Reason: {reason}", { paise: rupees(u.paise), on: date(u.on), undoneOn: date(u.undoneOn), reason: u.reason })}</p>)}

    <h2 style={{ marginTop: 28 }}>{t("Still owed on {to}", { to: date(s.to) })}</h2>
    <dl className="facts">
      <div><dt>{t("On bills")}</dt><dd><b>{rupees(s.owedPaise)}</b><span>{s.advancePaise > 0 ? t("{advancePaise} received is not used on these bills", { advancePaise: rupees(s.advancePaise) }) : t(s.unpaid.length === 1 ? "{n} unpaid bill" : "{n} unpaid bills", { n: s.unpaid.length })}</span></dd></div>
      <div><dt>{t("Overdue")}</dt><dd><b>{rupees(s.overduePaise)}</b><span>{t("Past the due date")}</span></dd></div>
      <div><dt>{t("Promised")}</dt><dd><b>{rupees(s.promisedPaise)}</b><span>{t("The buyer gave a date. Not received")}</span></dd></div>
      {live && <div><dt>{t("Estimated in 30 days")}</dt><dd><b>{rupees(soon)}</b><span>{t("Our guess. Not received, and not on the buyer’s copy")}</span></dd></div>}
    </dl>
    {s.unpaid.length > 0 && <div className="sheet records"><table>
      <thead><tr><th>{t("Bill")}</th><th>{t("Due")}</th><th className="num">{t("Owed")}</th><th>{t("Status")}</th>{live && <th>{t("Expected")}</th>}</tr></thead>
      <tbody>{s.unpaid.map((b) => <tr key={b.id}>
        <td data-label={t("Bill")}><Link href={`/receivables/${b.id}`}>{b.number}</Link></td>
        <td data-label={t("Due")}>{say(date(b.dueOn))}</td>
        <td data-label={t("Owed")} className="num">{rupees(b.owedPaise)}</td>
        <td data-label={t("Status")}>{[b.overdue ? t("Overdue") : t("Not overdue"), b.disputed && t("In dispute"), b.promisedOn && t("Promised by {promisedOn}", { promisedOn: date(b.promisedOn) })].filter(Boolean).join(" · ")}</td>
        {live && <td data-label={t("Expected")}>{b.expectedOn ? say(date(b.expectedOn)) : "—"}</td>}
      </tr>)}</tbody>
    </table></div>}
  </>;
}

async function All({ data, csv, open }: { data: Shared & { buyers: Summary[] }; csv: string; open: (code: string) => string }) {
  const { t } = await getLabels();
  const sum = (f: (b: Summary) => number) => data.buyers.reduce((n, b) => n + f(b), 0);
  const total = { from: data.from, to: data.to, openingPaise: sum((b) => b.openingPaise), billedPaise: sum((b) => b.billedPaise), receivedPaise: sum((b) => b.receivedPaise), closingPaise: sum((b) => b.closingPaise) };
  const [owed, advance] = [sum((b) => b.owedPaise), sum((b) => b.advancePaise)];
  return <>
    <div className="topbar" style={{ margin: "24px 0 12px" }}><h2>{t("All buyers")}</h2>
      <a className="button" href={csv} download>{t("CSV for the accountant")}</a></div>
    <Demo on={data.demo} />
    <Balance s={total} />
    <p>{rich(t("{owed} is still owed on bills, {overduePaise} of it overdue.{lower}{link}"), { owed: rupees(owed), overduePaise: rupees(sum((b) => b.overduePaise)), lower: (advance > 0 && ` ${t("{advance} was received but is not used on these bills, so the closing balance is lower.", { advance: rupees(advance) })}`) || "", link: data.to === data.today && <>{" "}{rich(t("{link} shows the same amount owed, plus any bills dated after today."), { link: <Link href="/">{t("Today")}</Link> })}</> })}</p>
    <Notes undatedPaise={sum((b) => b.undatedPaise)} to={data.to} notes={{
      laterBills: sum((b) => b.notes.laterBills), laterPaise: sum((b) => b.notes.laterPaise), writtenOffBills: sum((b) => b.notes.writtenOffBills), writtenOffPaise: sum((b) => b.notes.writtenOffPaise), undone: [],
    }} />
    <Find label="Buyer or code"><div className="sheet records"><table>
      <thead><tr><th>{t("Buyer")}</th><th className="num">{t("Opening")}</th><th className="num">{t("Billed")}</th><th className="num">{t("Received")}</th><th className="num">{t("Closing")}</th><th className="num">{t("Overdue")}</th></tr></thead>
      <tbody>
        {data.buyers.map((b) => <tr key={b.buyer.code} data-find={`${b.buyer.name} ${b.buyer.code}`}>
          <td data-label={t("Buyer")}><Link href={open(b.buyer.code)}>{b.buyer.name}</Link><div className="hint">{b.buyer.code} · {b.entries === 1 ? t("1 entry") : t("{entries} entries", { entries: b.entries })}</div></td>
          <td data-label={t("Opening")} className="num">{rupees(b.openingPaise)}</td>
          <td data-label={t("Billed")} className="num">{rupees(b.billedPaise)}</td>
          <td data-label={t("Received")} className="num">{rupees(b.receivedPaise)}</td>
          <td data-label={t("Closing")} className="num"><b>{rupees(b.closingPaise)}</b></td>
          <td data-label={t("Overdue")} className="num">{rupees(b.overduePaise)}</td>
        </tr>)}
        {data.buyers.length === 0 && <tr><td colSpan={6} className="hint">{rich(t("No bills or payments yet. {link} first."), { link: <Link href="/upload">{t("Upload your bills")}</Link> })}</td></tr>}
      </tbody>
    </table></div></Find>
  </>;
}
