import { Icon, type SymbolName } from "@/components/Icon";
import Link from "next/link";
import { CashPanel, contactRules, day, daysBetween, DueTag, lateText } from "@/components/owner";
import { TodayLine } from "@/components/TodayLine";
import { inr, pct } from "@/lib/format";
import { LOCALE, type Translate } from "@/lib/i18n";
import { getLabels } from "@/lib/lang";
import { getMe } from "@/lib/me";
import { ownerGet } from "@/lib/ownerApi";
import type { CashView, OwnerOverview, OwnerTask, Receivable, SettingsResponse } from "@/lib/ownerTypes";

const CALLS_SHOWN = 4;

/** Last 30 days against the 30 before. In rupees, so a small earlier month cannot give a wild percentage. */
function receivedChange({ last30Days, previous30Days }: OwnerOverview["received"], t: Translate) {
  if (previous30Days === null) return t("Last 30 days · nothing earlier to compare");
  const change = last30Days - previous30Days;
  if (Math.round(change) === 0) return t("Last 30 days · same as the 30 before");
  const amount = inr(Math.abs(change), { compact: true });
  return t(change > 0 ? "Last 30 days · {amount} more than the 30 before" : "Last 30 days · {amount} less than the 30 before", { amount });
}

export default async function OwnerOverviewPage({ searchParams }: { searchParams: Promise<{ setup?: string }> }) {
  const { setup } = await searchParams;
  const { may } = await getMe();
  const [o, top, rules, cash, { tasks }] = await Promise.all([
    ownerGet<OwnerOverview>("/api/owner/overview"),
    ownerGet<{ items: Receivable[] }>("/api/owner/receivables?band=HIGH"),
    may.includes("rulesRead") ? ownerGet<SettingsResponse>("/api/owner/settings") : null,
    may.includes("cashRead") ? ownerGet<CashView>("/api/owner/cash") : null,
    ownerGet<{ tasks: OwnerTask[] }>("/api/owner/tasks"),
  ]);
  const { lang, t } = await getLabels();
  const s = o.summary;
  const r = o.reminders;
  const f = cash?.forecast;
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

  return (
    <>
      <div className="page-intro">
        <div><h1>{t("Overview")}</h1><p className="sub">{date}</p></div>
        <div className="quick">
          {may.includes("bills") && <Link className="button ghost" href="/upload"><Icon name="upload"/>{t("Upload bills")}</Link>}
          <Link className="button" href="/ask"><Icon name="spark"/>{t("Ask Rinmukti")}</Link>
        </div>
      </div>
      {setup === "done" && o.rulesApproved && <div role="status" className="banner good">{t("Your rules are saved. Reminders can start.")}</div>}
      {!o.rulesApproved && o.hasBills && may.includes("rulesWrite") && <div className="banner warning">{t("Reminders are waiting for you to approve your rules.")} <Link href="/setup">{t("Set up your rules")}</Link></div>}
      {!o.hasBills && may.includes("rulesWrite") && <section className="card first-steps">
        <h2>{t("Get started")}</h2>
        <p className="hint">{t("Three steps bring this page to life.")}</p>
        <ol>
          <li><Link href="/setup">{t("Set up your rules")}</Link>{o.rulesApproved && <b> {t("Done")}</b>}<span>{t("A few questions about your business. No reminder goes out before you approve.")}</span></li>
          <li><Link href="/upload">{t("Upload your unpaid bills")}</Link><span>{t("From Tally, Zoho Books, Excel or a scanned bill. Buyers are added too.")} <Link href="/receivables/new">{t("Or add one bill by hand.")}</Link></span></li>
          <li><Link href="/cash">{t("Enter your bank balance")}</Link>{cash?.balance && <b> {t("Done")}</b>}<span>{t("Rinmukti then warns you before cash runs short.")}</span></li>
        </ol>
      </section>}
      <div className="metrics">
        {metric(t("Outstanding"), inr(s.outstanding), s.openInvoices === 1 ? t("1 open bill") : t("{n} open bills", { n: s.openInvoices }), "wallet", "/receivables")}
        {metric(t("Overdue"), inr(s.overdue), overdueBills === 1 ? t("1 overdue bill") : t("{n} overdue bills", { n: overdueBills }), "clock", "/receivables?due=overdue")}
        {metric(t("Received"), inr(o.received.last30Days), receivedChange(o.received, t), "received", "/activity")}
        {metric(t("Days to get paid"), s.dso === null || !o.hasBills ? "—" : t("{n} days", { n: s.dso.toFixed(0) }), t("Based on {n} days of sales", { n: s.dsoPeriodDays }), "calendar", "/cash-cycle")}
      </div>
      {o.openDisputes > 0 && <div className="banner"><Link href="/disputes">
        {o.openDisputes === 1 ? t("Review 1 open dispute") : t("Review {n} open disputes", { n: o.openDisputes })} →
      </Link> {t("Collections are paused for these bills.")}</div>}


      {f && f.level !== "ok" && <CashPanel f={f} href="/cash" lang={lang} />}
      {cash && !f && o.hasBills && (
        <p style={{ margin: "20px 0" }}>
          {t("Want a warning before cash runs short?")} <Link href="/cash">{t("Enter your bank balance and payments")}</Link>
        </p>
      )}
      {cash?.balance?.askAgain && (
        <p style={{ margin: "20px 0" }}>
          {t("Your bank balance is {n} days old.", { n: cash.balance.age })} <Link href="/cash">{t("Update it")}</Link>
        </p>
      )}

      <div className="overview-grid">
        <TodayLine o={o} lang={lang} />
        <section className="card priorities">
          <div className="section-title"><h2>{t("Calls for today")} <span className="count">{tasks.length}</span></h2>
            <Link href="/tasks">{t("View all")} <Icon name="arrow" size={15}/></Link>
          </div>
        {tasks.length === 0 ? (
          <p className="hint">{t("Nothing waiting for you. Reminders are doing their part.")}</p>
        ) : (
          <ul className="todo">
            {tasks.slice(0, CALLS_SHOWN).map((task) => (
              <li key={task.reminderId}>
                <span aria-hidden className="avatar">{task.buyerName.split(/\s+/).slice(0,2).map(word=>word[0]).join("")}</span>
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
                  <Link className="button ghost" href="/buyers" aria-label={t("Add a phone number for {name}", { name: task.buyerName })}>
                    {t("Add phone")}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        )}
        {may.includes("cashRead") && <Link className="brief-link" href="/briefing"><Icon name="file" size={17}/>{t("Daily briefing")}<Icon name="arrow" size={16}/></Link>}
        </section>
      </div>
      <section className="grid two overview-lower">
        <div className="card scroll-x">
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
                      {(i.reasons.find((x) => x.points > 0) ?? i.reasons[0])?.text ?? "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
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
      </section>
      {o.pastStatutory.invoices > 0 && (
        <div className="banner warning">
          {t("{n} bills ({amount}) are past the 45-day threshold.", { n: o.pastStatutory.invoices, amount: inr(o.pastStatutory.amount) })} <Link href="/recovery">{t("Review recovery options")}</Link>
        </div>
      )}
    </>
  );
}
