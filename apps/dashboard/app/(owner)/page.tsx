import Link from "next/link";
import { Status, Tile } from "@/components/charts";
import { AmountBars, CashHeadline, contactText, day, dueText } from "@/components/owner";
import { inr, pct } from "@/lib/format";
import { ownerGet } from "@/lib/ownerApi";
import type { CashView, OwnerOverview, Receivable, SettingsResponse } from "@/lib/ownerTypes";

export default async function OwnerOverviewPage() {
  const [o, top, { settings }, cash] = await Promise.all([
    ownerGet<OwnerOverview>("/api/owner/overview"),
    ownerGet<{ items: Receivable[] }>("/api/owner/receivables?band=HIGH"),
    ownerGet<SettingsResponse>("/api/owner/settings"),
    ownerGet<CashView>("/api/owner/cash"),
  ]);
  const s = o.summary;
  const r = o.reminders;
  const overdueShare = s.outstanding ? s.overdue / s.outstanding : null;

  return (
    <>
      <div className="topbar">
        <div>
          <h1>Overview</h1>
          <p className="sub">As of {day(o.asOf)} · money in counts only books entries and gateway-confirmed payments</p>
        </div>
      </div>

      {cash.forecast && cash.forecast.level !== "ok" && (
        <CashHeadline f={cash.forecast}>
          <Link href="/cash">See who to call</Link>
        </CashHeadline>
      )}
      {!cash.forecast && (
        <p className="hint" style={{ marginTop: -8, marginBottom: 16 }}>
          Want a warning before cash runs short? <Link href="/cash">Enter your bank balance and payments</Link>
        </p>
      )}
      {cash.balance?.askAgain && (
        <p className="hint" style={{ marginTop: -8, marginBottom: 16 }}>
          Your bank balance is {cash.balance.age} days old. <Link href="/cash">Update it</Link>
        </p>
      )}

      {o.openTasks > 0 && (
        <div className="banner warning">
          <Status level="warning">
            {o.openTasks} {o.openTasks === 1 ? "invoice needs" : "invoices need"} a call or a decision from you.
          </Status>{" "}
          <Link href="/tasks">Open your tasks</Link>
        </div>
      )}

      <section className="grid tiles" aria-label="Key figures">
        <Tile label="Buyers owe you" value={inr(s.outstanding, { compact: true })} note={`${s.openInvoices} open invoices`} />
        <Tile label="Already late" value={inr(s.overdue, { compact: true })} note={`${pct(overdueShare)} of what you are owed`} />
        <Tile
          label="Likely to be late"
          value={inr(s.atRisk, { compact: true })}
          note={<Status level={s.atRisk > 0 ? "critical" : "good"}>{`${top.items.length} invoices flagged`}</Status>}
        />
        <Tile label={`Expected in next ${s.expectedWithinDays} days`} value={inr(s.expectedSoon, { compact: true })} note="From each buyer's payment history" />
        <Tile label="Days to get paid (DSO)" value={s.dso === null ? "—" : `${s.dso.toFixed(0)} days`} note={`Last ${s.dsoPeriodDays} days of sales`} />
        <Tile
          label="Received, last 30 days"
          value={inr(o.received.last30Days, { compact: true })}
          note={`${o.received.payments30Days} payments · ${inr(o.received.viaGateway30Days, { compact: true })} via reminder link`}
        />
      </section>

      <section className="grid two" style={{ marginTop: 16 }}>
        <div className="card">
          <h2>How late is the money?</h2>
          <AmountBars
            label="Amount owed by how late it is"
            countLabel="invoices"
            rows={o.ageing.map((a) => ({ name: a.bucket, amount: a.amount, count: a.invoices }))}
          />
          {o.pastStatutory.invoices > 0 && (
            <p className="hint" style={{ marginTop: 12 }}>
              {o.pastStatutory.invoices} invoices ({inr(o.pastStatutory.amount)}) are past the MSMED Act 45-day limit: the buyer owes
              interest under s.16 and you can file a case on the MSME Online Dispute Resolution (ODR) portal.
            </p>
          )}
        </div>
        <div className="card">
          <h2>Cash expected, next {o.expectedByWeek.length} weeks</h2>
          <AmountBars
            label="Expected payments by week"
            rows={o.expectedByWeek.map((w, i) => ({ name: i === 0 ? "This week" : `From ${day(w.weekStart)}`, amount: w.amount }))}
          />
          <p className="hint" style={{ marginTop: 12 }}>
            An estimate from each buyer&apos;s past delays, not a promise. Late invoices are counted in this week.
          </p>
        </div>
      </section>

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
                      <div className="hint">{i.invoiceNumber}</div>
                    </td>
                    <td className="num">{inr(i.outstanding)}</td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {day(i.dueDate)}
                      <div className="hint">{dueText(i.daysToDue)}</div>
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
