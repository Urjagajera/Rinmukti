import { Only } from "@/components/Only";
import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { contactText, day } from "@/components/owner";
import { API_URL } from "@/lib/api";
import { inr, ist } from "@/lib/format";
import { mayI } from "@/lib/me";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import { LANG_LABEL, SOURCE_LABEL, TONE_LABEL, type MessageRow, type PaymentRow, type ReminderRun, type SettingsResponse } from "@/lib/ownerTypes";

/** What happened to one reminder, and what to do about it. Simulated must never look like sent. */
function deliveryState(m: MessageRow): { level: string; label: string; next?: string } {
  switch (m.delivery) {
    case "simulated": return { level: "off", label: "Simulated, not sent" };
    case "sending": return { level: "warning", label: "Sending", next: m.nextAttemptAt ? `Not confirmed yet. Next try after ${ist(m.nextAttemptAt)} IST.` : undefined };
    case "submitted": return { level: "good", label: "Sent", next: "Waiting for the buyer’s mail server to confirm." };
    case "delivered": return { level: "good", label: "Delivered" };
    case "bounced": return { level: "critical", label: "Not delivered", next: m.deliveryNote === "temporary" ? "The buyer’s mail server refused it this time." : "This address does not work. Ask the buyer for the right one." };
    case "complained": return { level: "critical", label: "Marked as spam", next: "All reminders to this buyer have stopped. Call them instead." };
    case "failed": return { level: "critical", label: "Not sent", next: m.deliveryNote === "sender_not_allowed" ? "The email service refused our sending address. Tell whoever runs the server." : "The email service refused it. Call the buyer, or check their address." };
    case "cancelled": return { level: "off", label: "Not sent, no longer needed" };
    default: return { level: "warning", label: "Not sure it was sent", next: "The email service gave no clear answer. Check with the buyer before sending another." };
  }
}

async function runNow() {
  "use server";
  const r = await ownerPost<ReminderRun>("/api/owner/reminders/run", {});
  revalidatePath("/", "layout");
  if (!r.ok || !r.data) redirect(`/activity?error=${encodeURIComponent(r.message ?? "Reminders could not run.")}`);
  const d = r.data;
  if (d.setupNeeded) redirect("/activity?setup=needed");
  const q = new URLSearchParams({ sent: String(d.messagesSent), covered: String(d.invoicesCovered), waiting: String(d.waiting) });
  for (const [k, n] of Object.entries(d.emails)) if (n) q.set(`mail_${k}`, String(n));
  if (d.nextAllowedAt) q.set("next", d.nextAllowedAt);
  if (d.waitingForPhone) q.set("nophone", String(d.waitingForPhone));
  if (d.ownerTasks) q.set("tasks", String(d.ownerTasks));
  redirect(`/activity?${q}`);
}

export default async function ActivityPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const [{ payments }, { messages }, rules] = await Promise.all([
    ownerGet<{ payments: PaymentRow[] }>("/api/owner/payments"),
    ownerGet<{ messages: MessageRow[] }>("/api/owner/messages"),
    (await mayI("rulesRead")) ? ownerGet<SettingsResponse>("/api/owner/settings") : null,
  ]);
  const receiptBase = (process.env.RINMUKTI_PUBLIC_URL ?? API_URL).replace(/\/$/, "");
  return (
    <>
      <div className="topbar">
        <div>
          <h1>Payments and reminders</h1>
          <p className="sub">Money received, and what happened to each reminder. SMS and WhatsApp are simulated.</p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Only may="bills"><Link className="button ghost" href="/activity/statement">Match a bank statement</Link></Only>
          <Only may="collect"><form action={runNow}>
            <button type="submit">Send due reminders now</button>
          </form></Only>
        </div>
      </div>
      {sp.error && <div className="banner critical">{sp.error}</div>}
      {sp.setup === "needed" && <div className="banner warning">Nothing was sent. <Link href="/setup">Approve your rules</Link> first, then reminders can go out.</div>}
      {sp.sent !== undefined && (
        <div className={`banner ${sp.mail_failed ? "critical" : Number(sp.sent) || sp.mail_sent ? "good" : "warning"}`}>
          {sp.mail_sent && `${sp.mail_sent} ${sp.mail_sent === "1" ? "email" : "emails"} sent. `}
          {sp.mail_waiting && `${sp.mail_waiting} ${sp.mail_waiting === "1" ? "email is" : "emails are"} waiting to be tried again. `}
          {sp.mail_failed && `${sp.mail_failed} ${sp.mail_failed === "1" ? "email" : "emails"} could not be sent. `}
          {Number(sp.sent)
            ? `${sp.sent} simulated messages recorded, not sent.`
            : sp.mail_sent || sp.mail_waiting || sp.mail_failed ? ""
            : "No message went out: nothing was due, or every buyer with a due reminder was already messaged today."}
          {Number(sp.waiting) > 0 &&
            ` ${sp.waiting} buyers wait for allowed hours${sp.next ? ` (next at ${ist(sp.next)} IST)` : ""}.`}
          {sp.nophone && <> {sp.nophone} buyers have no phone number: <Link href="/buyers">add it</Link>.</>}
          {sp.tasks && ` ${sp.tasks} new ${sp.tasks === "1" ? "call" : "calls"} for you.`}
        </div>
      )}
      <p className="hint" style={{ marginTop: -8, marginBottom: 16 }}>
        <Only may="collect">Sending also runs due <Link href="/voice">voice reminders</Link>, including scheduled live calls. </Only>{rules && `Contact hours follow ${contactText(rules.settings.contact)}. `}Opt-outs apply and WhatsApp requires consent. <Only may="rulesWrite"><Link href="/settings">Change the rules</Link></Only>
      </p>
      <section className="grid two">
        <div className="card scroll-x">
          <h2>Payments received</h2>
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Buyer</th>
                <th className="num">Amount</th>
                <th>How</th>
              </tr>
            </thead>
            <tbody>
              {payments.map((p, k) => (
                <tr key={k}>
                  <td style={{ whiteSpace: "nowrap" }}>{day(p.paidOn)}</td>
                  <td>
                    {p.buyerName}
                    <div className="hint"><Link href={`/receivables/${p.invoiceId}`}>{p.invoiceNumber}</Link></div>
                  </td>
                  <td className="num">{inr(p.amount)}</td>
                  <td>
                    {p.source === "gateway" ? (
                      <>
                        Reminder link (UPI)
                        {p.receiptToken && (
                          <div className="hint">
                            <a href={`${receiptBase}/ir/${p.receiptToken}`} target="_blank" rel="noreferrer">
                              Receipt {p.receiptNo}
                            </a>
                          </div>
                        )}
                      </>
                    ) : (
                      <span className="hint">{SOURCE_LABEL[p.source]}</span>
                    )}
                  </td>
                </tr>
              ))}
              {payments.length === 0 && (
                <tr>
                  <td colSpan={4} className="hint">
                    No payments yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="card">
          <h2>Reminder outbox</h2>
          {messages.length === 0 && <p className="hint">No reminders recorded yet.</p>}
          <div style={{ display: "grid", gap: 12 }}>
            {messages.map((m, k) => (
              <div key={k} style={{ borderBottom: "1px solid var(--grid)", paddingBottom: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                  <strong>{m.buyerName}</strong>
                  <span className="hint">
                    {ist(m.sentAt)} IST · {m.channel === "WHATSAPP" ? "WhatsApp" : m.channel === "EMAIL" ? "Email" : m.channel} · {TONE_LABEL[m.tone] ?? m.tone} ·{" "}
                    {LANG_LABEL[m.language] ?? m.language} · {m.invoices} {m.invoices === 1 ? "invoice" : "invoices"}
                    {m.linkOpened ? " · link opened" : ""}
                  </span>
                </div>
                {(() => {
                  const s = deliveryState(m);
                  return <div><span className={`status ${s.level}`}><span className="dot" aria-hidden />{s.label}</span>{s.next && <span className="hint"> · {s.next}</span>}</div>;
                })()}
                <details>
                  <summary>Show message</summary>
                  <p style={{ whiteSpace: "pre-wrap", fontSize: 13, margin: "6px 0 0" }}>{m.body}</p>
                </details>
              </div>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
