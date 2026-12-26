import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { day } from "@/components/owner";
import { ist, istDay } from "@/lib/format";
import { getLabels } from "@/lib/lang";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import type { DataControls } from "@/lib/ownerTypes";

const back = (q: string) => { revalidatePath("/", "layout"); redirect(`/settings/data?${q}`); };
const failed = (message?: string) => back(`error=${encodeURIComponent(message ?? "Try again.")}`);

async function requestDeletion(fd: FormData) {
  "use server";
  const r = await ownerPost("/api/owner/data/deletion", { pin: String(fd.get("pin") ?? ""), code: String(fd.get("code") ?? "") });
  if (r.ok) back("done=booked"); else failed(r.message);
}
async function cancelDeletion() {
  "use server";
  const r = await ownerPost("/api/owner/data/deletion/cancel", {});
  if (r.ok) back("done=cancelled"); else failed(r.message);
}

export default async function DataPage({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const [d, { lang, t, say }, sp] = await Promise.all([ownerGet<DataControls>("/api/owner/data"), getLabels(), searchParams]);
  const time = (iso: string) => say(`${ist(iso)} IST`);
  const s = d.stored;
  const pin = <label>{t("Your current PIN")}<input name="pin" type="password" inputMode="numeric" required maxLength={8} autoComplete="current-password"/></label>;
  return <>
    <p className="crumb"><Link href="/settings">{t("Settings")}</Link> / {t("Your records")}</p>
    <div className="topbar"><div><h1>{t("Your records")}</h1><p className="sub">{t("What is stored, how to take it with you, and how to delete it.")}</p></div></div>
    {sp.error && <div role="alert" className="banner critical">{say(sp.error)}</div>}
    {sp.done === "cancelled" && <div role="status" className="banner good">{t("The deletion is cancelled. Nothing was removed.")}</div>}
    {d.deletion && <div role="status" className="banner warning">
      <strong>{t("Your records will be deleted after {date}.", { date: day(istDay(d.deletion.executeAfter), lang) })}</strong> {t("Until then everything works as usual and any owner can cancel.")}
      <form action={cancelDeletion} style={{ marginTop: 10 }}><button type="submit">{t("Cancel the deletion")}</button></form>
    </div>}

    <h2 className="account-head">{t("What is stored")}</h2>
    <dl className="stored">
      {([[t("Bills"), s.bills], [t("Buyers"), s.buyers], [t("Payments"), s.payments], [t("Proof files"), s.proofs], [t("Messages"), s.messages], [t("Calls"), s.calls], [t("People you added"), s.team]] as const)
        .map(([name, n]) => <div key={name}><dt>{name}</dt><dd>{n.toLocaleString("en-IN")}</dd></div>)}
    </dl>
    <p className="hint">{t("Also your rules, cash entries, promised dates, reported problems and the history of changes.")}</p>
    <p>{d.lastBackup
      ? t("Last tested backup: {time}. If something fails, records can be brought back to that moment.", { time: time(d.lastBackup) })
      : t("There is no tested backup yet. Download your records to keep your own copy.")}</p>

    <h2 className="account-head">{t("Download your records")}</h2>
    <p className="prose">{t("One ZIP file with a table for each kind of record, which opens in Excel or Google Sheets, and your proof files. PINs and private links are left out. It has your buyers' contact details, so keep it private.")}</p>
    {d.downloadedAt && <p className="hint">{t("Last downloaded {time}.", { time: time(d.downloadedAt) })}</p>}
    {d.registered
      ? <form action="/settings/data/download" method="post" className="card account-form" style={{ maxWidth: 460 }}>{pin}<button type="submit">{t("Download")}</button></form>
      : <p className="hint">{t("Only the owner who registered the business can download or delete the records.")}</p>}

    {!d.deletion && d.registered && <>
      <h2 className="account-head">{t("Delete your records")}</h2>
      <details className="delete-records">
        <summary>{t("I want to stop using Rinmukti and delete everything")}</summary>
        <ul>
          <li>{t("Nothing is removed for {n} days, and any owner can cancel until then. After that it cannot be undone.", { n: d.waitDays })}</li>
          <li>{t("Then your bills, buyers, payments, proof files, messages and team are removed. Nobody can sign in, and payment links and receipts stop opening.")}</li>
          <li>{t("Download your records first. You may need them for years for your accounts and taxes, and Rinmukti will not have them.")}</li>
        </ul>
        <h3>{t("What is kept, and why")}</h3>
        <ul>
          <li>{t("The history of changes, with bill numbers, amounts, notes and team names in it. Its entries are locked together so that nobody can alter them, and removing yours would break the proof for every business.")}</li>
          <li>{t("Your business code and the date of deletion, as proof that it was done and so that nobody else can use the code.")}</li>
          <li>{t("Backups made before the deletion, for up to {n} days. If one is used, your records are deleted again.", { n: d.backupsKeptDays })}</li>
          <li>{t("What the payment, email and calling companies keep in their own records. Ask them directly.")}</li>
        </ul>
        <form action={requestDeletion} className="card account-form" style={{ maxWidth: 460 }}>
          <label>{t("Type your business code, {code}, to confirm", { code: d.code })}<input name="code" required maxLength={20} autoComplete="off" spellCheck={false} style={{ textTransform: "uppercase" }}/></label>
          {pin}
          <button type="submit" className="ghost danger">{t("Delete after {n} days", { n: d.waitDays })}</button>
        </form>
      </details>
    </>}
  </>;
}
