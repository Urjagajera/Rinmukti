import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { BandStatus, day } from "@/components/owner";
import { inr } from "@/lib/format";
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
  const { buyers } = await ownerGet<{ buyers: BuyerRow[] }>("/api/owner/buyers");
  return (
    <>
      <div className="topbar">
        <div>
          <h1>Buyers</h1>
          <p className="sub">Most overdue first. Contact rules apply to every reminder from the next run.</p>
        </div>
        <Link className="button" href="/credit">Review buyer credit</Link>
      </div>
      {sp.saved && <div className="banner good">{sp.saved}: saved. The change is in the audit log.</div>}
      {sp.error && <div className="banner critical">{sp.error}</div>}
      <div className="sheet records buyers">
        <table>
          <thead>
            <tr>
              <th>Buyer</th>
              <th className="num">Owed</th>
              <th className="num">Late</th>
              <th>Risk</th>
              <th className="num">Paid, 90 days</th>
              <th>Last reminder</th>
              <th>Reminders</th>
              <th>WhatsApp</th>
            </tr>
          </thead>
          <tbody>
            {buyers.map((b) => (
              <tr key={b.buyerCode}>
                <td data-label="Buyer">
                  <Link href={`/receivables?buyer=${encodeURIComponent(b.buyerCode)}`}><strong>{b.name}</strong></Link>
                  <div className="hint">
                    {b.buyerCode} · {b.city ? `${b.city} · ` : ""}{LANG_LABEL[b.language] ?? b.language}
                  </div>
                  <Link className="hint" href={`/credit?buyer=${encodeURIComponent(b.buyerCode)}`}>Check credit →</Link>
                  <details open={!b.phone}>
                    <summary className="hint">{b.phone ?? "No phone: reminders are waiting"}</summary>
                    <form action={setContact} style={{ display: "flex", gap: 6, marginTop: 4 }}>
                      <input type="hidden" name="code" value={b.buyerCode} />
                      <input type="hidden" name="field" value="phone" />
                      <input
                        name="phone" type="tel" required maxLength={20} defaultValue={b.phone ?? ""} placeholder="10-digit number"
                        aria-label={`Phone number of ${b.name}`} style={{ width: 150, padding: "4px 8px" }}
                      />
                      <button type="submit" className="ghost" style={{ padding: "3px 10px", fontSize: 13 }}>Save</button>
                    </form>
                  </details>
                </td>
                <td data-label="Owed" className="num">
                  {inr(b.outstanding)}
                  <div className="hint">{b.openInvoices} open</div>
                </td>
                <td data-label="Overdue" className="num">{b.overdue ? <span className="late-tag">{inr(b.overdue)}</span> : "—"}</td>
                <td data-label="Risk">
                  <BandStatus band={b.worstBand} />
                </td>
                <td data-label="Paid, 90 days" className="num">{b.paidLast90Days ? inr(b.paidLast90Days) : "—"}</td>
                <td data-label="Last reminder" style={{ whiteSpace: "nowrap" }}>{day(b.lastMessageOn)}</td>
                <td data-label="Reminders">
                  <div className="hint" style={{ marginBottom: 4 }}>
                    {b.optedOut ? "Stopped (buyer asked)" : "On"}
                  </div>
                  <Toggle code={b.buyerCode} field="optedOut" on={b.optedOut} onLabel="Turn back on" offLabel="Stop" />
                </td>
                <td data-label="WhatsApp">
                  <div className="hint" style={{ marginBottom: 4 }}>
                    {b.whatsappOptIn ? "Consent given" : "SMS only"}
                  </div>
                  <Toggle code={b.buyerCode} field="whatsappOptIn" on={b.whatsappOptIn} onLabel="Remove consent" offLabel="Buyer agreed" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint" style={{ marginTop: 8 }}>
        WhatsApp is used only when the buyer agreed to it; otherwise SMS. A buyer who replies STOP is never messaged again until
        you turn reminders back on with their agreement.
      </p>
    </>
  );
}
