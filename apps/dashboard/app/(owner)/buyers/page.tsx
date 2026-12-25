import { Only } from "@/components/Only";
import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { BandStatus, day } from "@/components/owner";
import { inr } from "@/lib/format";
import { getLabels } from "@/lib/lang";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import { LANG_LABEL, type BuyerRow } from "@/lib/ownerTypes";

async function setContact(formData: FormData) {
  "use server";
  const code = String(formData.get("code") ?? "");
  const field = String(formData.get("field"));
  const value = formData.get("value") === "true";
  const body =
    field === "phone" ? { phone: String(formData.get("phone") ?? "") }
    : field === "optedOut" ? { optedOut: value }
    : { whatsappOptIn: value };
  const r = await ownerPost(`/api/owner/buyers/${encodeURIComponent(code)}/contact`, body);
  revalidatePath("/buyers");
  redirect(r.ok ? `/buyers?saved=${encodeURIComponent(code)}` : `/buyers?error=${encodeURIComponent(r.message ?? "Not saved")}`);
}

function Toggle({ code, field, on, onLabel, offLabel }: { code: string; field: string; on: boolean; onLabel: string; offLabel: string }) {
  return (
    <form action={setContact}>
      <input type="hidden" name="code" value={code} />
      <input type="hidden" name="field" value={field} />
      <input type="hidden" name="value" value={String(!on)} />
      <button type="submit" className="ghost" style={{ padding: "3px 10px", fontSize: 13 }}>
        {on ? onLabel : offLabel}
      </button>
    </form>
  );
}

export default async function BuyersPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const sp = await searchParams;
  const { lang, t } = await getLabels();
  const { buyers } = await ownerGet<{ buyers: BuyerRow[] }>("/api/owner/buyers");
  return (
    <>
      <div className="topbar">
        <div>
          <h1>{t("Buyers")}</h1>
          <p className="sub">{t("Most overdue first. Contact rules apply to every reminder from the next run.")}</p>
        </div>
        <Only may="creditRead"><Link className="button" href="/credit">{t("Review buyer credit")}</Link></Only>
      </div>
      {sp.saved && <div className="banner good">{t("{code}: saved. The change is in the audit log.", { code: sp.saved })}</div>}
      {sp.error && <div role="alert" className="banner critical">{sp.error}</div>}
      <Only may="contacts" locked><div className="sheet records buyers">
        <table>
          <thead>
            <tr>
              <th>{t("Buyer")}</th>
              <th className="num">{t("Owed")}</th>
              <th className="num">{t("Overdue")}</th>
              <th>{t("Risk")}</th>
              <th className="num">{t("Paid, 90 days")}</th>
              <th>{t("Last reminder")}</th>
              <th>{t("Reminders")}</th>
              <th>WhatsApp</th>
            </tr>
          </thead>
          <tbody>
            {buyers.map((b) => (
              <tr key={b.buyerCode}>
                <td data-label={t("Buyer")}>
                  <Link href={`/buyers/${encodeURIComponent(b.buyerCode)}`}><strong>{b.name}</strong></Link>
                  <div className="hint">
                    {b.buyerCode} · {b.city ? `${b.city} · ` : ""}{LANG_LABEL[b.language] ?? b.language}
                  </div>
                  <Only may="creditRead"><Link className="hint" href={`/credit?buyer=${encodeURIComponent(b.buyerCode)}`}>{t("Check credit")} →</Link></Only>
                  <details open={!b.phone}>
                    <summary className="hint">{b.phone ?? t("No phone: reminders are waiting")}</summary>
                    <form action={setContact} style={{ display: "flex", gap: 6, marginTop: 4 }}>
                      <input type="hidden" name="code" value={b.buyerCode} />
                      <input type="hidden" name="field" value="phone" />
                      <input
                        name="phone" type="tel" required maxLength={20} defaultValue={b.phone ?? ""} placeholder={t("10-digit number")}
                        aria-label={t("Phone number of {name}", { name: b.name })} style={{ width: 150, padding: "4px 8px" }}
                      />
                      <button type="submit" className="ghost" style={{ padding: "3px 10px", fontSize: 13 }}>{t("Save")}</button>
                    </form>
                  </details>
                </td>
                <td data-label={t("Owed")} className="num">
                  {inr(b.outstanding)}
                  <div className="hint">{t("{n} open", { n: b.openInvoices })}</div>
                </td>
                <td data-label={t("Overdue")} className="num">{b.overdue ? <span className="late-tag">{inr(b.overdue)}</span> : "—"}</td>
                <td data-label={t("Risk")}>
                  <BandStatus band={b.worstBand} isNew={b.newBuyer} lang={lang} />
                </td>
                <td data-label={t("Paid, 90 days")} className="num">{b.paidLast90Days ? inr(b.paidLast90Days) : "—"}</td>
                <td data-label={t("Last reminder")} style={{ whiteSpace: "nowrap" }}>{day(b.lastMessageOn, lang)}</td>
                <td data-label={t("Reminders")}>
                  <div className="hint" style={{ marginBottom: 4 }}>
                    {b.optedOut ? t("Stopped (buyer asked)") : t("On")}
                  </div>
                  <Toggle code={b.buyerCode} field="optedOut" on={b.optedOut} onLabel={t("Turn back on")} offLabel={t("Stop")} />
                </td>
                <td data-label="WhatsApp">
                  <div className="hint" style={{ marginBottom: 4 }}>
                    {b.whatsappOptIn ? t("Consent given") : t("SMS only")}
                  </div>
                  <Toggle code={b.buyerCode} field="whatsappOptIn" on={b.whatsappOptIn} onLabel={t("Remove consent")} offLabel={t("Buyer agreed")} />
                </td>
              </tr>
            ))}
            {buyers.length === 0 && <tr><td colSpan={8} className="hint"><Link href="/upload">{t("No buyers yet. Upload your first bills and they are added.")}</Link></td></tr>}
          </tbody>
        </table>
      </div></Only>
      <p className="hint" style={{ marginTop: 8 }}>
        {t("WhatsApp is used only when the buyer agreed to it; otherwise SMS. A buyer who replies STOP is never messaged again until you turn reminders back on with their agreement.")}
      </p>
    </>
  );
}
