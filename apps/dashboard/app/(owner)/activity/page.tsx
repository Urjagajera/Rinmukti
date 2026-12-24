import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { contactText, day } from "@/components/owner";
import { API_URL } from "@/lib/api";
import { inr, ist } from "@/lib/format";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import { LANG_LABEL, TONE_LABEL, type MessageRow, type PaymentRow, type ReminderRun, type SettingsResponse } from "@/lib/ownerTypes";

async function runNow() {
  "use server";
  const r = await ownerPost<ReminderRun>("/api/owner/reminders/run", {});
  revalidatePath("/", "layout");
  if (!r.ok || !r.data) redirect(`/activity?error=${encodeURIComponent(r.message ?? "Reminders could not run.")}`);
  const d = r.data;
  const q = new URLSearchParams({ sent: String(d.messagesSent), covered: String(d.invoicesCovered), waiting: String(d.waiting) });
  if (d.nextAllowedAt) q.set("next", d.nextAllowedAt);
  if (d.waitingForPhone) q.set("nophone", String(d.waitingForPhone));
  if (d.ownerTasks) q.set("tasks", String(d.ownerTasks));
  redirect(`/activity?${q}`);
}

export default async function ActivityPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const [{ payments }, { messages }, { settings }] = await Promise.all([
    ownerGet<{ payments: PaymentRow[] }>("/api/owner/payments"),
    ownerGet<{ messages: MessageRow[] }>("/api/owner/messages"),
    ownerGet<SettingsResponse>("/api/owner/settings"),
  ]);
  const receiptBase = (process.env.RINMUKTI_PUBLIC_URL ?? API_URL).replace(/\/$/, "");
  return (
    <>
      <div className="topbar">
        <div>
          <h1>Payments and reminders</h1>
          <p className="sub">Payments and simulated messages. SMS and WhatsApp reminders stay in the demo outbox.</p>
        </div>
        <form action={runNow}>
          <button type="submit">Send due reminders now</button>
        </form>
      </div>
      {sp.error && <div className="banner critical">{sp.error}</div>}
      {sp.sent !== undefined && (
        <div className={`banner ${Number(sp.sent) ? "good" : "warning"}`}>
          {Number(sp.sent)
            ? `${sp.sent} messages recorded, covering ${sp.covered} invoices.`
            : "No message went out: nothing was due, or every buyer with a due reminder was already messaged today."}
          {Number(sp.waiting) > 0 &&
            ` ${sp.waiting} buyers wait for allowed hours${sp.next ? ` (next at ${ist(sp.next)} IST)` : ""}.`}
          {sp.nophone && <> {sp.nophone} buyers have no phone number: <Link href="/buyers">add it</Link>.</>}
          {sp.tasks && ` ${sp.tasks} new ${sp.tasks === "1" ? "call" : "calls"} for you.`}
        </div>
      )}
      <p className="hint" style={{ marginTop: -8, marginBottom: 16 }}>
        This also runs due <Link href="/voice">voice reminders</Link>, including scheduled live calls. Contact hours follow {contactText(settings.contact)}. Opt-outs apply and WhatsApp requires consent. <Link href="/settings">Change the rules</Link>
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
                    <div className="hint">{p.invoiceNumber}</div>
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
                      <span className="hint">From your books</span>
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
                    {ist(m.sentAt)} IST · {m.channel === "WHATSAPP" ? "WhatsApp" : m.channel} · {TONE_LABEL[m.tone] ?? m.tone} ·{" "}
                    {LANG_LABEL[m.language] ?? m.language} · {m.invoices} {m.invoices === 1 ? "invoice" : "invoices"}
                    {m.linkOpened ? " · link opened" : ""}
                  </span>
                </div>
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
