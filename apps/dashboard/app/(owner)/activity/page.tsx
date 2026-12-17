import { day } from "@/components/owner";
import { API_URL } from "@/lib/api";
import { inr, ist } from "@/lib/format";
import { ownerGet } from "@/lib/ownerApi";
import { LANG_LABEL, TONE_LABEL, type MessageRow, type PaymentRow } from "@/lib/ownerTypes";

export default async function ActivityPage() {
  const [{ payments }, { messages }] = await Promise.all([
    ownerGet<{ payments: PaymentRow[] }>("/api/owner/payments"),
    ownerGet<{ messages: MessageRow[] }>("/api/owner/messages"),
  ]);
  const receiptBase = (process.env.RINMUKTI_PUBLIC_URL ?? API_URL).replace(/\/$/, "");
  return (
    <>
      <div className="topbar">
        <div>
          <h1>Payments &amp; reminders</h1>
          <p className="sub">Money in, newest first, and the messages buyers received.</p>
        </div>
      </div>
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
          <h2>Reminders sent</h2>
          {messages.length === 0 && <p className="hint">No reminders sent yet.</p>}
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
