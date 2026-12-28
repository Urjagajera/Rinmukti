import { Icon, type SymbolName } from "@/components/Icon";
import Link from "next/link";
import { Suspense } from "react";
import { contactRules, day, daysBetween, DueTag, lateText } from "@/components/owner";
import { AskBalance, TodayCash, type Contact } from "@/components/today/TodayCash";
import { TodaySkeleton } from "@/components/today/TodaySkeleton";
import today from "@/components/today/today.module.css";
import { TodayLine } from "@/components/TodayLine";
import { inr, ist, istDay, pct } from "@/lib/format";
import { LOCALE, localize, type Translate } from "@/lib/i18n";
import { getLabels } from "@/lib/lang";
import { getMe } from "@/lib/me";
import { ownerGet } from "@/lib/ownerApi";
import { revalidatePath } from "next/cache";
import { AGENDA } from "@/components/agenda";
import { Tour } from "@/components/Tour";
import type { Key } from "@/lib/i18n";
import { ownerPost } from "@/lib/ownerApi";
import type { BuyerRow, CashView, OwnerOverview, OwnerTask, PaymentRow, Receivable, SettingsResponse } from "@/lib/ownerTypes";
import type { Notices } from "../../../../packages/db/src/agenda";

/** What Collections has agreed with buyers, from the same list as Notifications. Plain due dates are left out. */
const AGREED: Partial<Record<Notices["items"][number]["kind"], Key>> = {
  promise: "Promised by {date}", installment: "Installment due {date}", callback: "Call back on {date}", call: "Call booked for {date}", dispute: "Disputed since {date}",
};
const LIST = 8;
const TROUBLE: Record<OwnerOverview["service"][number]["component"], { what: Key; todo: Key }> = {
  reminders: { what: "Automatic reminders have stopped.", todo: "Due reminders are kept and go out when it works again. If a bill is urgent, call the buyer." },
  briefings: { what: "Daily briefings are late.", todo: "You can still save one yourself under Daily briefing." },
  payments: { what: "Some payments could not be confirmed yet.", todo: "If a buyer says they paid, ask for the payment reference. Do not ask them to pay again." },
};

async function finishTour() {
  "use server";
  await ownerPost("/api/owner/me/tour", {});
  revalidatePath("/");
}
const initials = (name: string) => name.split(/\s+/).slice(0, 2).map((word) => word[0]).join("");

/** Last 30 days against the 30 before. In rupees, so a small earlier month cannot give a wild percentage. */
function receivedChange({ last30Days, previous30Days }: OwnerOverview["received"], t: Translate) {
  if (previous30Days === null) return t("Last 30 days · nothing earlier to compare");
  const change = last30Days - previous30Days;
  if (Math.round(change) === 0) return t("Last 30 days · same as the 30 before");
  const amount = inr(Math.abs(change), { compact: true });
  return t(change > 0 ? "Last 30 days · {amount} more than the 30 before" : "Last 30 days · {amount} less than the 30 before", { amount });
}

/** Shown in place at once, with its shape, while the figures load. Not a loading.tsx: that would also cover every other page. */
export default function TodayPage({ searchParams }: { searchParams: Promise<{ setup?: string; tour?: string }> }) {
  return <Suspense fallback={<TodaySkeleton/>}><Today searchParams={searchParams}/></Suspense>;
}

/** How to reach the buyers who could close the gap. */
async function contactsFor(cash: CashView | null, tasks: OwnerTask[]): Promise<Record<string, Contact>> {
  const codes = new Set(cash?.forecast?.shortfall?.canHelp.map((b) => b.buyerCode));
  if (codes.size === 0) return {};
  const { buyers } = await ownerGet<{ buyers: BuyerRow[] }>("/api/owner/buyers");
  return Object.fromEntries(buyers.filter((b) => codes.has(b.buyerCode))
    .map((b) => [b.buyerCode, { phone: b.phone, whatsapp: tasks.find((task) => task.buyerCode === b.buyerCode)?.whatsapp }]));
}

async function Today({ searchParams }: { searchParams: Promise<{ setup?: string; tour?: string }> }) {
  const { setup, tour } = await searchParams;
  const { may, role, tourDone } = await getMe();
  const collections = role === "COLLECTIONS";
  const accountant = role === "ACCOUNTANT";
  const [o, top, rules, cash, { tasks }, agreed, payments] = await Promise.all([
    ownerGet<OwnerOverview>("/api/owner/overview"),
    ownerGet<{ items: Receivable[] }>("/api/owner/receivables?band=HIGH"),
    may.includes("rulesRead") ? ownerGet<SettingsResponse>("/api/owner/settings") : null,
    may.includes("cashRead") ? ownerGet<CashView>("/api/owner/cash") : null,
    ownerGet<{ tasks: OwnerTask[] }>("/api/owner/tasks"),
    collections ? ownerGet<Notices>("/api/owner/notices")
      .then((n) => n.items.filter((i) => AGREED[i.kind]).sort((a, b) => Number(a.kind === "dispute") - Number(b.kind === "dispute"))) : [],
    accountant ? ownerGet<{ payments: PaymentRow[] }>("/api/owner/payments").then((p) => p.payments) : [],
  ]);
  const { lang, t, say } = await getLabels();
  const s = o.summary;
  const r = o.reminders;
  const f = cash?.forecast;
  const contacts = may.includes("collect") ? await contactsFor(cash, tasks) : {};
  const leads = cash !== null && o.hasBills;
  // The owner's own bills, for the numbers in the water.
  const numbers = [...(f?.shortfall ? [...f.shortfall.coming, ...f.shortfall.canHelp].map((b) => b.amount) : []), ...top.items.map((i) => i.outstanding)].slice(0, 24);
  const overdueBills = o.ageing.slice(1).reduce((n, b) => n + b.invoices, 0);
  const daysLate = (due: string) => daysBetween(due, o.asOf);

  const metric = (label: string, value: string, caption: string, icon: SymbolName, href: string) => (
    <Link href={href} className="metric">
      <span>{label}<i><Icon name={icon} size={19}/></i></span>
      <strong>{value}</strong><small>{caption}</small>
    </Link>
  );
  const date = new Date(o.asOf + "T00:00:00Z").toLocaleDateString(lang === "en" ? "en-GB" : LOCALE[lang], {
    weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
  });

  const calls = (
      <section className="card priorities" data-tour="calls">
        <div className="section-title"><h2>{t("Calls for today")} <span className="count">{tasks.length}</span></h2>
          <Link href="/tasks">{t("View all")} <Icon name="arrow" size={15}/></Link>
        </div>
      {tasks.length === 0 ? (
        <p className="hint">{t("Nothing waiting for you. Reminders are doing their part.")}</p>
      ) : (
        <ul className="todo">
          {tasks.slice(0, collections ? LIST : 4).map((task) => (
            <li key={task.reminderId}>
              <span aria-hidden className="avatar">{initials(task.buyerName)}</span>
              <div title={task.invoiceNumber}>
                <strong>{task.buyerName}</strong>
                <span className="late-tag">
                  {task.missedPromise ? t("Missed the promised {date}", { date: day(task.missedPromise, lang) }) : lateText(daysLate(task.dueDate), lang)}
                </span>
              </div>
              <span className="amt">{inr(task.outstanding)}</span>
              {task.buyerPhone ? (
                <a className="call-btn" href={`tel:${task.buyerPhone}`} aria-label={t("Call {name}", { name: task.buyerName })}>
                  <Icon name="phone" size={16}/>
                </a>
              ) : (
                <Link className="button ghost" href={`/buyers/${encodeURIComponent(task.buyerCode)}?edit=1`} aria-label={t("Add a phone number for {name}", { name: task.buyerName })}>
                  {t("Add phone")}
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
      {may.includes("cashRead") && <Link className="brief-link" href="/briefing"><Icon name="file" size={17}/>{t("Daily briefing")}<Icon name="arrow" size={16}/></Link>}
      </section>
  );
  const flagged = (
      <div className="card scroll-x" data-tour="risk">
        <div className="section-title"><h2>{t("Likely to be late")}</h2><Link href="/receivables?band=HIGH">{t("View all")} <Icon name="arrow" size={15}/></Link></div>
        <p className="hint">{t("{amount} across {n} flagged bills", { amount: inr(s.atRisk), n: top.items.length })}</p>
        {top.items.length === 0 ? (
          <p className="hint">{t("No bill is flagged right now.")}</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>{t("Buyer")}</th>
                <th className="num">{t("Owed")}</th>
                <th>{t("Due")}</th>
                <th>{t("Main reason")}</th>
              </tr>
            </thead>
            <tbody>
              {top.items.slice(0, 6).map((i) => (
                <tr key={i.invoiceId}>
                  <td>
                    {i.buyerName}
                    <div className="hint">{i.invoiceNumber} {i.status === "disputed" && <Link href="/disputes">{t("On hold")}</Link>}</div>
                  </td>
                  <td className="num">{inr(i.outstanding)}</td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    {day(i.dueDate, lang)}
                    <div><DueTag daysToDue={i.daysToDue} lang={lang} /></div>
                  </td>
                  <td className="hint" style={{ color: "var(--text-2)" }}>
                    {localize((i.reasons.find((x) => x.points > 0) ?? i.reasons[0])?.text ?? "—", lang)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
  );
  const reminders = (
      <div className="card">
        <h2>{t("Reminders and promises")}</h2>
        <p className="hint">{t("{amount} via payment links in the last 30 days", { amount: inr(o.received.viaGateway30Days) })}</p>
        <table>
          <tbody>
            <tr>
              <td>{t("Reminders recorded, last 7 days")}</td>
              <td className="num">{r.messages7Days}</td>
            </tr>
            <tr>
              <td>{t("Buyer opened the payment link")}</td>
              <td className="num">
                {r.linkOpened7Days} <span className="hint">({pct(r.messages7Days ? r.linkOpened7Days / r.messages7Days : null)})</span>
              </td>
            </tr>
            <tr>
              <td>{t("Paid within 7 days of a reminder")}</td>
              <td className="num">
                {r.paidWithin7Days} <span className="hint">({pct(r.messages7Days ? r.paidWithin7Days / r.messages7Days : null)})</span>
              </td>
            </tr>
            <tr>
              <td>{t("Buyers have promised a date")}</td>
              <td className="num">
                {inr(o.promises.amount)}{" "}
                <span className="hint">
                  ({o.promises.invoices === 1 ? t("1 bill") : t("{n} bills", { n: o.promises.invoices })})
                </span>
              </td>
            </tr>
            <tr>
              <td>{t("Promised dates kept / missed, last 30 days")}</td>
              <td className="num">
                {o.promises.kept30Days} / {o.promises.broken30Days}
              </td>
            </tr>
            <tr>
              <td>{t("Buyers who asked not to be messaged")}</td>
              <td className="num">{r.buyersOptedOut}</td>
            </tr>
          </tbody>
        </table>
        <p className="hint" style={{ marginTop: 8 }}>
          {rules && <>{t("Contact hours: {rules}", { rules: contactRules(rules.settings.contact, lang) })}{" · "}</>}
          <Link href="/activity">{t("See messages")}</Link>{may.includes("rulesWrite") && <> · <Link href="/settings">{t("Change the rules")}</Link></>}
        </p>
      </div>
  );
  const list = (id: string, title: string, href: string, empty: string, rows: Array<{ key: string; name: string; note: string; late?: boolean; amount: number; href?: string }>) => (
    <section className="card priorities" data-tour={id}>
      <div className="section-title"><h2>{title}</h2><Link href={href}>{t("View all")} <Icon name="arrow" size={15}/></Link></div>
      {rows.length === 0 ? <p className="hint">{empty}</p> : <ul className="todo">
        {rows.slice(0, LIST).map((x) => <li key={x.key}>
          <span aria-hidden className="avatar">{initials(x.name)}</span>
          <div><strong>{x.href ? <Link href={x.href}>{x.name}</Link> : x.name}</strong><span className={x.late ? "late-tag" : "hint"}>{x.note}</span></div>
          <span className="amt">{inr(x.amount)}</span>
        </li>)}
      </ul>}
    </section>
  );
  const outstanding = metric(t("Outstanding"), inr(s.outstanding), s.openInvoices === 1 ? t("1 open bill") : t("{n} open bills", { n: s.openInvoices }), "wallet", "/receivables");
  const overdue = metric(t("Overdue"), inr(s.overdue), overdueBills === 1 ? t("1 overdue bill") : t("{n} overdue bills", { n: overdueBills }), "clock", "/receivables?due=overdue");
  const received = metric(t("Received"), inr(o.received.last30Days), receivedChange(o.received, t), "received", "/activity");

  return (
    <>
      {(tour || !tourDone) && <Tour role={role} hasBills={o.hasBills} lang={lang} replay={!!tour} finish={finishTour}/>}
      <div className={leads ? today.bar : "page-intro"}>
        {leads ? <span>{date}</span> : <div><h1>{t("Today")}</h1><p className="sub">{date}</p></div>}
        <div className="quick">
          {accountant && <Link className="button ghost" href="/receivables/new"><Icon name="bill"/>{t("Add bill")}</Link>}
          {may.includes("bills") && <Link data-tour="upload" className={accountant ? "button" : "button ghost"} href="/upload"><Icon name="upload"/>{t("Upload bills")}</Link>}
          {collections && <Link className="button ghost" href="/calendar"><Icon name="calendar"/>{t("Payment calendar")}</Link>}
          {!accountant && <Link className="button" href="/ask"><Icon name="spark"/>{t("Ask Rinmukti")}</Link>}
        </div>
      </div>
      {o.records.restoredFrom && <div role="status" className="banner warning"><strong>{t("Your records were brought back from a backup made {time}.", { time: say(`${ist(o.records.restoredFrom)} IST`) })}</strong> {t("Reminders and calls are paused while they are checked. Add anything you recorded after that time again.")}</div>}
      {o.records.deletionOn && <div role="status" className="banner warning"><strong>{t("Your records will be deleted after {date}.", { date: day(istDay(o.records.deletionOn), lang) })}</strong>{may.includes("team") && <> <Link href="/settings/data">{t("See or cancel this")}</Link></>}</div>}
      {o.service.filter((p) => p.component !== "briefings" || may.includes("cashRead")).map((p) => (
        <div key={p.component} role="status" className="banner warning"><strong>{t(TROUBLE[p.component].what)}</strong>
          {p.lastSuccess && <> {t("Last worked {time} IST.", { time: say(ist(p.lastSuccess)) })}</>} {t(TROUBLE[p.component].todo)}</div>))}
      {setup === "done" && o.rulesApproved && <div role="status" className="banner good">{t("Your rules are saved. Reminders can start.")}</div>}
      {!o.rulesApproved && o.hasBills && may.includes("rulesWrite") && <div className="banner warning">{t("Reminders are waiting for you to approve your rules.")} <Link href="/setup">{t("Set up your rules")}</Link></div>}
      {!o.rulesApproved && o.hasBills && collections && <div className="banner">{t("Reminders start after an owner approves the rules.")}</div>}
      {!o.hasBills && may.includes("bills") && <section className="card first-steps" data-tour="start">
        <h2>{t("Get started")}</h2>
        {may.includes("rulesWrite") && <p className="hint">{t("Three steps bring this page to life.")}</p>}
        <ol>
          {may.includes("rulesWrite") && <li><Link href="/setup">{t("Set up your rules")}</Link>{o.rulesApproved && <b> {t("Done")}</b>}<span>{t("A few questions about your business. No reminder goes out before you approve.")}</span></li>}
          <li><Link href="/upload">{t("Upload your unpaid bills")}</Link><span>{t("From Tally, Zoho Books, Excel or a scanned bill. Buyers are added too.")} <Link href="/receivables/new">{t("Or add one bill by hand.")}</Link></span></li>
          <li><Link href="/cash">{t("Enter your bank balance")}</Link>{cash?.balance && <b> {t("Done")}</b>}<span>{t("Rinmukti then warns you before cash runs short.")}</span></li>
        </ol>
      </section>}
      {!o.hasBills && !may.includes("bills") && <p className="banner">{t("No bills yet. They appear here after an owner or accountant adds them.")}</p>}
      {leads && (f ? <TodayCash f={f} contacts={contacts} mayCollect={may.includes("collect")} numbers={numbers}/> : <AskBalance mayWrite={may.includes("cashWrite")} numbers={numbers}/>)}
      {f && cash?.outgoings.length === 0 && <p className="banner">{t("No salaries, rent or other payments are recorded, so a shortage may be missed.")} <Link href="/cash">{t("Add them")}</Link></p>}
      {cash?.balance?.askAgain && may.includes("cashWrite") && <p className="banner">{t("Your bank balance is {n} days old.", { n: cash.balance.age })} <Link href="/cash">{t("Update it")}</Link></p>}
      <div className="metrics" data-tour="metrics">
        {collections ? <>
          {metric(t("Calls for today"), String(tasks.length), t("Reminders were not enough"), "phone", "/tasks")}
          {overdue}
          {metric(t("Promised"), inr(o.promises.amount), o.promises.invoices === 1 ? t("1 bill") : t("{n} bills", { n: o.promises.invoices }), "calendar", "/calendar")}
          {metric(t("Promises kept / missed"), `${o.promises.kept30Days} / ${o.promises.broken30Days}`, t("Last 30 days"), "shield", "/calendar")}
        </> : <>
          {outstanding}
          {overdue}
          {received}
          {accountant
            ? metric(t("Last import"), o.lastImport ? day(o.lastImport.on, lang) : "—", o.lastImport ? t("Bills added: {n} · updated: {m}", { n: o.lastImport.created, m: o.lastImport.updated }) : t("No file uploaded yet"), "upload", "/upload")
            : metric(t("Days to get paid"), s.dso === null || !o.hasBills ? "—" : t("{n} days", { n: s.dso.toFixed(0) }), t("Based on {n} days of sales", { n: s.dsoPeriodDays }), "calendar", "/cash-cycle")}
        </>}
      </div>
      {o.openDisputes > 0 && <div className="banner"><Link href="/disputes">
        {o.openDisputes === 1 ? t("Review 1 open dispute") : t("Review {n} open disputes", { n: o.openDisputes })} →
      </Link> {t("Collections are paused for these bills.")}</div>}

      {collections ? <>
        <div className="overview-grid">
          {calls}
          {list("agreed", t("Promises and call-backs"), "/calendar", t("Nothing agreed for the next 7 days."), agreed.map((i) => ({
            key: i.key, name: i.buyerName, note: t(AGREED[i.kind]!, { date: day(i.date, lang) }) + (i.time ? `, ${i.time}` : ""), late: i.kind !== "dispute" && i.date < o.asOf, amount: i.amount, href: AGENDA[i.kind].href(i, true),
          })))}
        </div>
        <section className="grid two overview-lower">{flagged}{reminders}</section>
      </> : accountant ? <>
        <div className="overview-grid">
          <TodayLine o={o} lang={lang} />
          {list("payments", t("Latest payments"), "/activity", t("No payments yet."), payments.slice(0, 5).map((p, n) => ({
            key: `${p.invoiceNumber}-${n}`, name: p.buyerName, note: `${p.invoiceNumber} · ${day(p.paidOn, lang)}`, amount: p.amount,
          })))}
        </div>
      </> : <>
        <div className="overview-grid"><TodayLine o={o} lang={lang} />{calls}</div>
        <section className="grid two overview-lower">{flagged}{reminders}</section>
      </>}
      {o.pastStatutory.invoices > 0 && (
        <div className="banner warning">
          {t("{n} bills ({amount}) are past the legal payment limit.", { n: o.pastStatutory.invoices, amount: inr(o.pastStatutory.amount) })} <Link href="/recovery">{t("Review recovery options")}</Link>
        </div>
      )}
    </>
  );
}
