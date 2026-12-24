import { Icon, type SymbolName } from "@/components/Icon";
import Link from "next/link";
import { CashPanel, contactText, day, daysBetween, DueTag, lateText } from "@/components/owner";
import { TodayLine } from "@/components/TodayLine";
import { inr, pct } from "@/lib/format";
import { ownerGet } from "@/lib/ownerApi";
import type { CashView, OwnerOverview, OwnerTask, Receivable, SettingsResponse } from "@/lib/ownerTypes";

const CALLS_SHOWN = 4;

/** Last 30 days against the 30 before. In rupees, so a small earlier month cannot give a wild percentage. */
function receivedChange({ last30Days, previous30Days }: OwnerOverview["received"]) {
  if (previous30Days === null) return "Last 30 days · nothing earlier to compare";
  const change = last30Days - previous30Days;
  if (Math.round(change) === 0) return "Last 30 days · same as the 30 before";
  return `Last 30 days · ${inr(Math.abs(change), { compact: true })} ${change > 0 ? "more" : "less"} than the 30 before`;
}

export default async function OwnerOverviewPage() {
  const [o, top, { settings }, cash, { tasks }] = await Promise.all([
    ownerGet<OwnerOverview>("/api/owner/overview"),
    ownerGet<{ items: Receivable[] }>("/api/owner/receivables?band=HIGH"),
    ownerGet<SettingsResponse>("/api/owner/settings"),
    ownerGet<CashView>("/api/owner/cash"),
    ownerGet<{ tasks: OwnerTask[] }>("/api/owner/tasks"),
  ]);
  const s = o.summary;
  const r = o.reminders;
  const f = cash.forecast;
  const daysLate = (due: string) => daysBetween(due, o.asOf);

  const metric = (label: string, value: string, caption: string, icon: SymbolName, href: string) => (
    <Link href={href} className="metric">
      <span>{label}<i><Icon name={icon} size={19}/></i></span>
      <strong>{value}</strong><small>{caption}</small>
    </Link>
  );
  const date = new Date(o.asOf + "T00:00:00Z").toLocaleDateString("en-GB", {
    weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
  });

  return (
    <>
      <div className="page-intro">
        <div><h1>Overview</h1><p className="sub">{date}</p></div>
        <div className="quick">
          <Link className="button ghost" href="/upload"><Icon name="upload"/>Upload bills</Link>
          <Link className="button" href="/ask"><Icon name="spark"/>Ask Rinmukti</Link>
        </div>
      </div>
      <div className="metrics">
        {metric("Outstanding", inr(s.outstanding), s.openInvoices + " open bills", "wallet", "/receivables")}
        {metric("Overdue", inr(s.overdue), o.ageing.slice(1).reduce((n,b)=>n+b.invoices,0) + " overdue bills", "clock", "/receivables?due=overdue")}
        {metric("Received", inr(o.received.last30Days), receivedChange(o.received), "received", "/activity")}
        {metric("Days to get paid", s.dso === null ? "—" : s.dso.toFixed(0) + " days", "Based on " + s.dsoPeriodDays + " days of sales", "calendar", "/cash-cycle")}
      </div>
      {o.openDisputes > 0 && <div className="banner"><Link href="/disputes">
        Review {o.openDisputes} open {o.openDisputes === 1 ? "dispute" : "disputes"} →
      </Link> Collections are paused for these bills.</div>}


      {f && f.level !== "ok" && <CashPanel f={f} href="/cash" />}
      {!f && (
        <p style={{ margin: "20px 0" }}>
          Want a warning before cash runs short? <Link href="/cash">Enter your bank balance and payments</Link>
        </p>
      )}
      {cash.balance?.askAgain && (
        <p style={{ margin: "20px 0" }}>
          Your bank balance is {cash.balance.age} days old. <Link href="/cash">Update it</Link>
        </p>
      )}

      <div className="overview-grid">
        <TodayLine o={o} />
        <section className="card priorities">
          <div className="section-title"><h2>Calls for today <span className="count">{tasks.length}</span></h2>
            <Link href="/tasks">View all <Icon name="arrow" size={15}/></Link>
          </div>
        {tasks.length === 0 ? (
          <p className="hint">Nothing waiting for you. Reminders are doing their part.</p>
        ) : (
          <ul className="todo">
            {tasks.slice(0, CALLS_SHOWN).map((t) => (
              <li key={t.reminderId}>
                <span aria-hidden className="avatar">{t.buyerName.split(/\s+/).slice(0,2).map(word=>word[0]).join("")}</span>
                <div title={t.invoiceNumber}>
                  <strong>{t.buyerName}</strong>
                  <span className="late-tag">
                    {t.missedPromise ? `Missed the promised ${day(t.missedPromise)}` : lateText(daysLate(t.dueDate))}
                  </span>
                </div>
                <span className="amt">{inr(t.outstanding)}</span>
                {t.buyerPhone ? (
                  <a className="call-btn" href={`tel:${t.buyerPhone}`} aria-label={`Call ${t.buyerName}`}>
                    <Icon name="phone" size={16}/>
                  </a>
                ) : (
                  <Link className="button ghost" href="/buyers" aria-label={`Add a phone number for ${t.buyerName}`}>
                    Add phone
                  </Link>
                )}
              </li>
            ))}
          </ul>
        )}
        <Link className="brief-link" href="/briefing"><Icon name="file" size={17}/>Daily briefing<Icon name="arrow" size={16}/></Link>
        </section>
      </div>
      <section className="grid two overview-lower">
        <div className="card scroll-x">
          <div className="section-title"><h2>Likely to be late</h2><Link href="/receivables?band=HIGH">View all <Icon name="arrow" size={15}/></Link></div>
          <p className="hint">{inr(s.atRisk)} across {top.items.length} flagged bills</p>
          {top.items.length === 0 ? (
            <p className="hint">No invoice is flagged right now.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Buyer</th>
                  <th className="num">Owed</th>
                  <th>Due</th>
                  <th>Main reason</th>
                </tr>
              </thead>
              <tbody>
                {top.items.slice(0, 6).map((i) => (
                  <tr key={i.invoiceId}>
                    <td>
                      {i.buyerName}
                      <div className="hint">{i.invoiceNumber} {i.status === "disputed" && <Link href="/disputes">On hold</Link>}</div>
                    </td>
                    <td className="num">{inr(i.outstanding)}</td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {day(i.dueDate)}
                      <div><DueTag daysToDue={i.daysToDue} /></div>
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
          <h2>Reminders and promises</h2>
          <p className="hint">{inr(o.received.viaGateway30Days)} via payment links in the last 30 days</p>
          <table>
            <tbody>
              <tr>
                <td>Reminders recorded, last 7 days</td>
                <td className="num">{r.messages7Days}</td>
              </tr>
              <tr>
                <td>Buyer opened the payment link</td>
                <td className="num">
                  {r.linkOpened7Days} <span className="hint">({pct(r.messages7Days ? r.linkOpened7Days / r.messages7Days : null)})</span>
                </td>
              </tr>
              <tr>
                <td>Paid within 7 days of a reminder</td>
                <td className="num">
                  {r.paidWithin7Days} <span className="hint">({pct(r.messages7Days ? r.paidWithin7Days / r.messages7Days : null)})</span>
                </td>
              </tr>
              <tr>
                <td>Buyers have promised a date</td>
                <td className="num">
                  {inr(o.promises.amount)}{" "}
                  <span className="hint">
                    ({o.promises.invoices} {o.promises.invoices === 1 ? "invoice" : "invoices"})
                  </span>
                </td>
              </tr>
              <tr>
                <td>Promised dates kept / missed, last 30 days</td>
                <td className="num">
                  {o.promises.kept30Days} / {o.promises.broken30Days}
                </td>
              </tr>
              <tr>
                <td>Buyers who asked not to be messaged</td>
                <td className="num">{r.buyersOptedOut}</td>
              </tr>
            </tbody>
          </table>
          <p className="hint" style={{ marginTop: 8 }}>
            Reminders follow these contact hours {contactText(settings.contact)}, with every due invoice in one message.{" "}
            <Link href="/activity">See messages</Link> · <Link href="/settings">Change the rules</Link>
          </p>
        </div>
      </section>
      {o.pastStatutory.invoices > 0 && (
        <div className="banner warning">
          {o.pastStatutory.invoices} bills ({inr(o.pastStatutory.amount)}) are past the 45-day threshold. <Link href="/recovery">Review recovery options</Link>
        </div>
      )}
    </>
  );
}
