import Link from "next/link";
import { CashPanel, contactText, day, daysBetween, DueTag, lateText } from "@/components/owner";
import { TodayLine } from "@/components/TodayLine";
import { inr, inrWords, pct } from "@/lib/format";
import { ownerGet } from "@/lib/ownerApi";
import type { CashView, OwnerOverview, OwnerTask, Receivable, SettingsResponse } from "@/lib/ownerTypes";

const CALLS_SHOWN = 4;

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

  return (
    <>
      <h1 className="sr-only">Today</h1>
      <p style={{ margin: "0 0 14px" }}><Link href="/ask">Ask Rinmukti →</Link> <span className="hint">Check overdue balances, calls and cash flow</span></p>
      {o.openDisputes > 0 && <div className="banner"><Link href="/disputes">
        Review {o.openDisputes} open {o.openDisputes === 1 ? "dispute" : "disputes"} →
      </Link> Collections are paused for these bills.</div>}
      <TodayLine o={o} />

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

      <section style={{ marginTop: 28 }}>
        <h2>Calls for today</h2>
        {tasks.length === 0 ? (
          <p className="hint">Nothing waiting for you. Reminders are doing their part.</p>
        ) : (
          <ul className="todo">
            {tasks.slice(0, CALLS_SHOWN).map((t) => (
              <li key={t.reminderId}>
                <div>
                  <strong>{t.buyerName}</strong> <span className="hint">{t.invoiceNumber}</span>
                  <br />
                  <span className="late-tag">
                    {t.missedPromise ? `Missed the promised ${day(t.missedPromise)}` : lateText(daysLate(t.dueDate))}
                  </span>
                </div>
                <span className="amt">{inr(t.outstanding)}</span>
                {t.buyerPhone ? (
                  <a className="button ghost" href={`tel:${t.buyerPhone}`} aria-label={`Call ${t.buyerName}`}>
                    Call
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
        {tasks.length > 0 && (
          <p style={{ margin: "4px 0 0" }}>
            <Link href="/tasks">{tasks.length > CALLS_SHOWN ? `See all ${tasks.length} and note what you did` : "Note what you did"}</Link>
          </p>
        )}
      </section>

      <dl className="facts">
        <div>
          <dt>Buyers owe you</dt>
          <dd>
            <b>{inrWords(s.outstanding)}</b>
            <span>{s.openInvoices} open bills</span>
          </dd>
        </div>
        <div>
          <dt>Likely to be late</dt>
          <dd>
            <b>{inrWords(s.atRisk)}</b>
            <span>{top.items.length} bills flagged</span>
          </dd>
        </div>
        <div>
          <dt>Received, last 30 days</dt>
          <dd>
            <b>{inrWords(o.received.last30Days)}</b>
            <span>{inr(o.received.viaGateway30Days, { compact: true })} through reminder links</span>
          </dd>
        </div>
        <div>
          <dt>Days to get paid</dt>
          <dd>
            <b>{s.dso === null ? "—" : `${s.dso.toFixed(0)} days`}</b>
            <span>Last {s.dsoPeriodDays} days of sales</span>
          </dd>
        </div>
      </dl>
      {o.pastStatutory.invoices > 0 && (
        <p className="hint">
          {o.pastStatutory.invoices} bills ({inr(o.pastStatutory.amount)}) are past the MSMED Act 45-day limit: the buyer owes
          interest under s.16 and you can file a case on the MSME Online Dispute Resolution (ODR) portal.
        </p>
      )}

      <section className="grid two" style={{ marginTop: 16 }}>
        <div className="card scroll-x">
          <h2>Likely to be late</h2>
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
          {top.items.length > 6 && (
            <p style={{ marginTop: 8 }}>
              <Link href="/receivables?band=HIGH">See all {top.items.length}</Link>
            </p>
          )}
        </div>
        <div className="card">
          <h2>Reminders and promises</h2>
          <table>
            <tbody>
              <tr>
                <td>Messages sent, last 7 days</td>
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
            Reminders go out only {contactText(settings.contact)}, with every due invoice in one message.{" "}
            <Link href="/activity">See messages</Link> · <Link href="/settings">Change the rules</Link>
          </p>
        </div>
      </section>
    </>
  );
}
