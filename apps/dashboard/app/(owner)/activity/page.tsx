import { Only } from "@/components/Only";
import { Find } from "@/components/Find";
import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { contactRules, day } from "@/components/owner";
import { API_URL } from "@/lib/api";
import { inr, ist, pct } from "@/lib/format";
import { LOCALE } from "@/lib/i18n";
import { getLabels } from "@/lib/lang";
import { mayI } from "@/lib/me";
import { Proofs } from "./Proofs";
import type { PaymentProof } from "../../../../../packages/db/src/paymentProofs";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import { SOURCE_LABEL, type OwnerOverview, type PaymentRow, type ReminderRun, type SettingsResponse } from "@/lib/ownerTypes";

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
  const { lang, t, say } = await getLabels();
  const [{ proofs, today }, { payments }, o, rules] = await Promise.all([
    ownerGet<{ proofs: PaymentProof[]; today: string }>("/api/owner/payment-proofs"),
    ownerGet<{ payments: PaymentRow[] }>("/api/owner/payments"),
    ownerGet<OwnerOverview>("/api/owner/overview"),
    (await mayI("rulesRead")) ? ownerGet<SettingsResponse>("/api/owner/settings") : null,
  ]);
  const r = o.reminders;
  const receiptBase = (process.env.RINMUKTI_PUBLIC_URL ?? API_URL).replace(/\/$/, "");
  return (
    <>
      <div className="topbar">
        <div>
          <h1>{t("Payments and reminders")}</h1>
          <p className="sub">{t("Money received, and what happened to each reminder. SMS and WhatsApp are simulated.")}</p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Only may="bills"><Link className="button ghost" href="/activity/statement">{t("Match a bank statement")}</Link></Only>
          <Only may="collect"><form action={runNow}>
            <button type="submit">{t("Send due reminders now")}</button>
          </form></Only>
        </div>
      </div>
      {sp.proof === "verified" && <div role="status" className="banner good">{t("Signed. The money is on the bills, and the buyer can see the signed record.")}</div>}
      {sp.proof === "refused" && <div role="status" className="banner good">{t("Answered. The buyer can read your reason, and reminders continue.")}</div>}
      {sp.error && <div role="alert" className="banner critical">{say(sp.error)}</div>}
      {sp.setup === "needed" && <div role="alert" className="banner warning">{t("Nothing was sent. Approve your rules first, then reminders can go out.")} <Link href="/setup">{t("Approve your rules")}</Link></div>}
      {sp.sent !== undefined && (
        <div role="status" className={`banner ${sp.mail_failed ? "critical" : Number(sp.sent) || sp.mail_sent ? "good" : "warning"}`}>
          {[
            sp.mail_sent && t("Emails sent: {n}.", { n: sp.mail_sent }),
            sp.mail_waiting && t("Emails waiting to be tried again: {n}.", { n: sp.mail_waiting }),
            sp.mail_failed && t("Emails that could not be sent: {n}.", { n: sp.mail_failed }),
            Number(sp.sent) ? t(sp.sent === "1" ? "1 simulated message recorded, not sent." : "{n} simulated messages recorded, not sent.", { n: sp.sent })
              : !(sp.mail_sent || sp.mail_waiting || sp.mail_failed) && t("No message went out: nothing was due, or every buyer with a due reminder was already messaged today."),
            Number(sp.waiting) > 0 && (sp.next ? t(sp.waiting === "1" ? "1 buyer waits for allowed hours (next at {time} IST)." : "{n} buyers wait for allowed hours (next at {time} IST).", { n: sp.waiting!, time: ist(sp.next, true, LOCALE[lang]) }) : t(sp.waiting === "1" ? "1 buyer waits for allowed hours." : "{n} buyers wait for allowed hours.", { n: sp.waiting! })),
            sp.tasks && t("New calls for you: {n}.", { n: sp.tasks }),
          ].filter(Boolean).join(" ")}
          {sp.nophone && <> {t(sp.nophone === "1" ? "1 buyer has no phone number." : "{n} buyers have no phone number.", { n: sp.nophone })} <Link href="/buyers">{t("Add it")}</Link></>}
        </div>
      )}
      <p className="hint" style={{ marginTop: -8, marginBottom: 16 }}>
        <Only may="collect">{t("Sending also runs due voice reminders, including scheduled live calls.")} <Link href="/voice">{t("Open voice reminders")}</Link>. </Only>{rules && `${t("Contact hours: {rules}", { rules: contactRules(rules.settings.contact, lang) })}. `}{t("Opt-outs apply and WhatsApp requires consent.")} <Only may="rulesWrite"><Link href="/settings">{t("Change the rules")}</Link></Only>
      </p>
      <Proofs proofs={proofs} today={today} mayAnswer={await mayI("bills")} publicUrl={receiptBase}/>
      <section className="grid two" style={{ alignItems: "start" }}>
        <div className="card scroll-x">
          <div className="section-title"><h2>{t("Payments received")}</h2><Link href="/help#payment">{t("A payment is missing?")}</Link></div>
          <Find label="Buyer, bill or receipt" groups={[{ value: "gateway", label: "Paid online" }, { value: "cash", label: "Cash" }, { value: "bank", label: "Bank transfer or cheque" }, { value: "books_import", label: "From your books" }]}><table>
            <thead>
              <tr>
                <th>{t("Date")}</th>
                <th>{t("Buyer")}</th>
                <th className="num">{t("Amount")}</th>
                <th>{t("How")}</th>
              </tr>
            </thead>
            <tbody>
              {payments.map((p, k) => (
                <tr key={k} data-find={`${p.buyerName} ${p.invoiceNumber} ${p.receiptNo ?? ""}`} data-group={p.source}>
                  <td style={{ whiteSpace: "nowrap" }}>{day(p.paidOn, lang)}</td>
                  <td>
                    {p.buyerName}
                    <div className="hint"><Link href={`/receivables/${p.invoiceId}`}>{p.invoiceNumber}</Link></div>
                  </td>
                  <td className="num">{inr(p.amount)}</td>
                  <td>
                    {p.source === "gateway" ? (
                      <>
                        {t("Reminder link (UPI)")}
                        {p.receiptToken && (
                          <div className="hint">
                            <a href={`${receiptBase}/ir/${p.receiptToken}`} target="_blank" rel="noreferrer">
                              {t("Receipt {no}", { no: p.receiptNo ?? "" })}
                            </a>
                          </div>
                        )}
                      </>
                    ) : (
                      <span className="hint">{t(SOURCE_LABEL[p.source])}</span>
                    )}
                  </td>
                </tr>
              ))}
              {payments.length === 0 && (
                <tr>
                  <td colSpan={4} className="hint">
                    {t("No payments yet.")}
                  </td>
                </tr>
              )}
            </tbody>
          </table></Find>
        </div>
        <div className="card">
          <div className="section-title"><h2>{t("Reminders and promises")}</h2><Link href="/activity/reminders">{t("See every reminder")}</Link></div>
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
        </div>
      </section>
    </>
  );
}
