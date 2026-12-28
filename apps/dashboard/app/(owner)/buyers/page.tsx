import { Only } from "@/components/Only";
import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { BuyerChanges } from "@/components/BuyerChanges";
import { Find } from "@/components/Find";
import { Icon } from "@/components/Icon";
import { BandStatus, day } from "@/components/owner";
import { inr } from "@/lib/format";
import { getLabels } from "@/lib/lang";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import { LANG_LABEL, type BuyerRow } from "@/lib/ownerTypes";
import type { BuyerChange } from "../../../../../packages/db/src/buyerDetails";

async function setContact(formData: FormData) {
  "use server";
  const code = String(formData.get("code") ?? "");
  const field = String(formData.get("field"));
  const value = formData.get("value") === "true";
  const body = field === "optedOut" ? { optedOut: value } : { whatsappOptIn: value };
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
      <button type="submit" className="ghost" style={{ padding: "3px 10px", fontSize: 14 }}>
        {on ? onLabel : offLabel}
      </button>
    </form>
  );
}

export default async function BuyersPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string; answered?: string }> }) {
  const sp = await searchParams;
  const { lang, t } = await getLabels();
  const { buyers, changes } = await ownerGet<{ buyers: BuyerRow[]; changes: BuyerChange[] }>("/api/owner/buyers");
  return (
    <>
      <div className="topbar">
        <div>
          <h1>{t("Buyers")}</h1>
          <p className="sub">{t("Most overdue first. Contact rules apply to every reminder from the next run.")}</p>
        </div>
        <div className="quick">
          <Only may="creditRead"><Link className="button ghost" href="/credit">{t("Review buyer credit")}</Link></Only>
          <Only may="contacts"><Link className="button" href="/buyers/new"><Icon name="people"/>{t("Add buyer")}</Link></Only>
        </div>
      </div>
      {sp.saved && <div className="banner good">{t("{code}: saved. The change is in Change history.", { code: sp.saved })}</div>}
      {sp.error && <div role="alert" className="banner critical">{sp.error}</div>}
      {sp.answered && <div role="status" className="banner good">{t("Your answer is saved.")}</div>}
      <BuyerChanges changes={changes} back="/buyers" named/>
      <Find label="Buyer, code, city or phone" groups={[{ value: "overdue", label: "Overdue" }, { value: "high", label: "Likely late" }, { value: "nophone", label: "No phone number" }, { value: "stopped", label: "Reminders stopped" }]}>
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
              <tr key={b.buyerCode} data-find={[b.name, b.buyerCode, b.city, b.phone].filter(Boolean).join(" ")}
                data-group={[b.overdue && "overdue", b.worstBand === "HIGH" && "high", !b.phone && "nophone", b.optedOut && "stopped"].filter(Boolean).join(" ")}>
                <td data-label={t("Buyer")}>
                  <Link href={`/buyers/${encodeURIComponent(b.buyerCode)}`}><strong>{b.name}</strong></Link>
                  <div className="hint">
                    {b.buyerCode} · {b.city ? `${b.city} · ` : ""}{LANG_LABEL[b.language] ?? b.language}
                  </div>
                  <Only may="creditRead"><Link className="hint" href={`/credit?buyer=${encodeURIComponent(b.buyerCode)}`}>{t("Check credit")} →</Link></Only>
                  <div className="hint">{b.phone ?? t("No phone: reminders are waiting")} · <Link href={`/buyers/${encodeURIComponent(b.buyerCode)}?edit=1`} aria-label={t("Edit the details of {name}", { name: b.name })}>{b.phone ? t("Edit details") : t("Add phone")}</Link></div>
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
      </div></Only></Find>
      <p className="hint" style={{ marginTop: 8 }}>
        {t("WhatsApp is used only when the buyer agreed to it; otherwise SMS. A buyer who replies STOP is never messaged again until you turn reminders back on with their agreement.")}
      </p>
    </>
  );
}
