import { getLabels } from "@/lib/lang";
import { rich } from "@/lib/rich";
import { Only } from "@/components/Only";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { BandStatus, day, DueTag } from "@/components/owner";
import { Icon, type SymbolName } from "@/components/Icon";
import { inr } from "@/lib/format";
import { mayI } from "@/lib/me";
import { promiseNotes } from "@/lib/promiseWords";
import { BuyerChanges } from "@/components/BuyerChanges";
import { IdentityReview } from "./IdentityReview";
import { Passport } from "./Passport";
import type { BuyerPassport } from "../../../../../../packages/db/src/buyerPassport";
import type { BuyerBusiness } from "../../../../../../packages/db/src/buyerDetails";
import { DetailsForm, type DetailsState } from "./DetailsForm";
import { readForm } from "./readForm";
import { HistoryAccess, type MadeCode } from "./HistoryAccess";
import { revalidatePath } from "next/cache";
import { ContactButton } from "@/components/ContactButton";
import { Advice } from "@/components/Advice";
import type { OwnerTask } from "@/lib/ownerTypes";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import { LANG_LABEL, STATUS_LABEL } from "@/lib/ownerTypes";
import type { BuyerProfile } from "../../../../../../packages/db/src/buyerProfile";
import type { BuyerChange } from "../../../../../../packages/db/src/buyerDetails";
import type { BuyerAccessRow } from "../../../../../../packages/db/src/buyerAccess";

const EVENTS: Record<BuyerProfile["events"][number]["kind"], [string, SymbolName]> = {
  bill: ["Bill issued", "bill"], payment: ["Payment", "received"], reminder: ["Reminder", "chat"], call: ["Call", "phone"],
  whatsapp: ["WhatsApp conversation, simulated", "chat"], task: ["You followed up", "people"], promise: ["Promised a date", "calendar"],
  promise_result: ["Promise", "calendar"], plan: ["Installment plan", "calendar"], dispute: ["Dispute raised", "flag"],
  dispute_resolved: ["Dispute resolved", "flag"], proof: ["Payment proof sent", "wallet"],
};

/** "24 Dec 2026, 12:00" from the API's IST text. */
const when = (at: string) =>
  new Date(`${at.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) +
  (at.length > 10 ? `, ${at.slice(11)}` : "");

async function saveCheck(code: string, version: number, _: string, fd: FormData): Promise<string> {
  "use server";
  const source = fd.get("source");
  const fields = source === "comparison" ? { pan: fd.get("pan") } :
    source === "duplicate" ? { other: fd.get("other"), otherVersion: Number(fd.get("otherVersion")) } : { outcome: fd.get("outcome") };
  const r = await ownerPost<{ result: string }>(`/api/owner/buyers/${encodeURIComponent(code)}/identity`, { source, version, ...fields });
  if (!r.ok) return r.status === 409 ? "stale" : r.status === 400 && source === "comparison" ? "invalid" : "failed";
  revalidatePath(`/buyers/${code}`);
  return r.data!.result;
}

/** The owner's answer to something that needed checking. */
async function answerReview(code: string, fd: FormData): Promise<void> {
  "use server";
  const r = await ownerPost(`/api/owner/reviews/${Number(fd.get("id"))}`, { from: fd.get("from"), to: fd.get("to"), note: String(fd.get("note") ?? "") });
  revalidatePath("/", "layout");
  redirect(`/buyers/${encodeURIComponent(code)}${r.ok ? "" : `?error=${encodeURIComponent(r.message ?? "Not saved")}`}#check`);
}

async function saveDetails(code: string, _: DetailsState, fd: FormData): Promise<DetailsState> {
  "use server";
  const values = readForm(fd);
  const r = await ownerPost(`/api/owner/buyers/${encodeURIComponent(code)}/details`, values);
  if (!r.ok) return { error: r.message ?? "Not saved", values };
  revalidatePath("/", "layout");
  redirect(`/buyers/${encodeURIComponent(code)}?saved=1`);
}

async function makeCode(code: string): Promise<{ made?: MadeCode; error?: string }> {
  "use server";
  const r = await ownerPost<MadeCode>(`/api/owner/buyers/${encodeURIComponent(code)}/access`, {});
  revalidatePath("/buyers", "layout");
  return r.ok && r.data ? { made: r.data } : { error: r.message ?? "No code was made. Try again." };
}
async function endAccess(code: string, id: number): Promise<{ error?: string }> {
  "use server";
  const r = await ownerPost(`/api/owner/buyers/${encodeURIComponent(code)}/access/${Number(id)}/end`, {});
  revalidatePath("/buyers", "layout");
  return r.ok || r.status === 404 ? {} : { error: r.message ?? "Try again." }; // ended already is what they wanted
}

export default async function BuyerPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ saved?: string; edit?: string; answered?: string; error?: string }> }) {
  const { lang, t, say } = await getLabels();
  const sp = await searchParams;
  const code = decodeURIComponent((await params).code);
  if (!/^[A-Za-z0-9_-]{1,30}$/.test(code)) notFound();
  const p = await ownerGet<Omit<BuyerProfile, "credit"> & { credit: BuyerProfile["credit"] | null; business?: Partial<Record<keyof BuyerBusiness, string | null>>; changes: BuyerChange[]; canCall: boolean; advice?: OwnerTask["advice"] }>(`/api/owner/buyers/${code}`);
  const b = p.buyer;
  const passport = p.business ? await ownerGet<BuyerPassport>(`/api/owner/buyers/${code}/passport`) : null, identity = passport?.identity;
  const access = (await mayI("collect")) ? (await ownerGet<{ access: BuyerAccessRow[] }>(`/api/owner/buyers/${code}/access`)).access : null;
  const promised = p.bills.filter((i) => i.promisedOn);
  const disputed = p.bills.filter((i) => i.status === "disputed");
  return (
    <>
      <p className="crumb"><Link href="/buyers">{t("Buyers")}</Link> / {b.code}</p>
      <div className="topbar">
        <div>
          <h1>{b.name}</h1>
          <p className="sub">
            {[b.city, b.contact, say(LANG_LABEL[b.language] ?? b.language)].filter(Boolean).join(" · ")}
            {" · "}{b.optedOut ? t("Reminders stopped") : b.whatsappOptIn ? t("Reminders by WhatsApp") : t("Reminders by SMS")}
          </p>
        </div>
        <div className="quick">
          {b.phone ? p.canCall ? <ContactButton id={b.code} channel="call" label={b.phone}/> : <span>{b.phone}</span> : <Only may="contacts"><Link className="button ghost" href={`/buyers/${encodeURIComponent(b.code)}?edit=1`}>{t("Add phone")}</Link></Only>}
          <Link className="button ghost" href={`/statements?buyer=${encodeURIComponent(b.code)}`}><Icon name="file"/>{t("Statement")}</Link>
          <Only may="bills"><Link className="button" href={`/receivables/new?buyer=${encodeURIComponent(b.code)}`}><Icon name="bill"/>{t("Add bill")}</Link></Only>
        </div>
      </div>

      {p.advice && (p.advice.contacts || p.advice.holds.length || p.advice.optedOut || p.advice.voiceStopped || p.advice.reply || p.advice.overdueDays) ? <Advice a={p.advice} code={b.code} bills={[]}/> : null}
      {sp.saved && <div role="status" className="banner good">{sp.saved === "new" ? t("Buyer added. Add their first bill when you have it.") : t("Saved. Every page shows the new details.")}</div>}
      {sp.answered && <div role="status" className="banner good">{t("Your answer is saved.")}</div>}
      {sp.error && <div role="alert" className="banner critical">{say(sp.error)}</div>}
      <BuyerChanges changes={p.changes} back={`/buyers/${encodeURIComponent(b.code)}`}/>
      <Only may="contacts"><details className="contact" open={sp.edit === "1"} key={sp.edit ?? ""}>
        <summary><strong>{t("Edit details")}</strong> <span className="hint">{[b.email ?? t("No email address"), b.gstin && `GSTIN ${b.gstin}`].filter(Boolean).join(" · ")}</span></summary>
        <DetailsForm business={p.business} initial={{ name: b.name, contact: b.contact, phone: b.phone, email: b.email, gstin: b.gstin, city: b.city, language: b.language }} save={saveDetails.bind(null, b.code)}/>
      </details></Only>
      {access && <HistoryAccess buyer={b.name} access={access} make={makeCode.bind(null, b.code)} end={endAccess.bind(null, b.code)} />}

      <dl className="facts">
        <div><dt>{t("Owed")}</dt><dd><b>{inr(p.outstanding)}</b><span>{t(p.bills.length === 1 ? "{n} unpaid bill" : "{n} unpaid bills", { n: p.bills.length })}</span></dd></div>
        <div><dt>{t("Overdue")}</dt><dd><b>{inr(p.overdue)}</b><span>{t("Past the due date")}</span></dd></div>
        {p.credit && <><div><dt>{t("Credit score")}</dt><dd><b>{p.credit.score ?? "—"}</b><span>{p.credit.score === null ? t("Limited history") : t("Out of 100")}</span></dd></div>
        <div><dt>{t("Credit limit")}</dt><dd><b>{p.credit.limit === null ? "—" : inr(p.credit.limit)}</b>
          <span><Link href={`/credit?buyer=${encodeURIComponent(b.code)}`}>{t("Review credit")}</Link></span></dd></div></>}
        <div><dt>{t("Promised dates kept")}</dt><dd><b>{p.promises.settled ? t("{kept} of {n}", { kept: p.promises.kept, n: p.promises.settled }) : "—"}</b>
          <span>{p.promises.settled ? `${t("Last 90 days.")} ${promiseNotes(p.promises, t)}` : t("No settled promises yet")}</span></dd></div>
      </dl>

      {p.credit && p.credit.warnings.length > 0 && <div className="banner warning">
        <strong>{t("Credit warnings")}</strong>
        <ul>{p.credit.warnings.map((w) => <li key={w}>{say(w)}</li>)}</ul>
      </div>}
      {disputed.length > 0 && <div className="banner">{rich(t(disputed.length === 1 ? "{link}. Collection is on hold for it." : "{link}. Collection is on hold for them."), { link: <Link href="/disputes">{t(disputed.length === 1 ? "{n} bill is in dispute" : "{n} bills are in dispute", { n: disputed.length })}</Link> })}</div>}
      {p.events.some((e) => e.kind === "proof" && e.detail === "Waiting for your check") && <div className="banner warning"><Link href="/activity#proofs">{t("Check the payment proof they sent")}</Link></div>}
      {promised.length > 0 && <div className="banner good">{t("Promised: {join}.", { join: promised.map((i) => t("{invoiceNumber} by {promisedOn}", { invoiceNumber: i.invoiceNumber, promisedOn: day(i.promisedOn, lang) })).join(", ") })}</div>}

      {passport && identity && <Passport p={passport} code={b.code} lang={lang} answer={answerReview.bind(null, b.code)}
        identity={<IdentityReview key={b.code + ":" + identity.version} data={identity} code={b.code} save={saveCheck.bind(null, b.code, identity.version)}/>}/>}

      <h2 id="unpaid">{t("Unpaid bills")}</h2>
      <div className="sheet records">
        <table>
          <thead><tr><th>{t("Bill")}</th><th className="num">{t("Owed")}</th><th>{t("Due")}</th><th>{t("Risk")}</th><th>{t("Expected")}</th></tr></thead>
          <tbody>
            {p.bills.map((i) => <tr key={i.invoiceId}>
              <td data-label={t("Bill")}><Link href={`/receivables/${i.invoiceId}`}>{i.invoiceNumber}</Link><div className="hint">{say(STATUS_LABEL[i.status] ?? i.status)}</div></td>
              <td data-label={t("Owed")} className="num">{inr(i.outstanding)}</td>
              <td data-label={t("Due")}>{day(i.dueDate, lang)} <DueTag daysToDue={i.daysToDue} lang={lang}/></td>
              <td data-label={t("Risk")}><BandStatus band={i.band} isNew={i.newBuyer} lang={lang}/></td>
              <td data-label={t("Expected")}>{day(i.expectedPayDate, lang)}</td>
            </tr>)}
            {p.bills.length === 0 && <tr><td colSpan={5} className="hint">{t("Nothing owed. {far}", { far: (b.paidBills > 0 && t(b.paidBills === 1 ? "{paidBills} bill paid so far." : "{paidBills} bills paid so far.", { paidBills: b.paidBills })) || "" })}</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="section-title" style={{ marginTop: 28 }}><h2>{t("Activity")}</h2><Link href={`/activity/reminders?q=${encodeURIComponent(b.code)}`}>{t("Did they get my reminders?")}</Link></div>
      {p.events.length === 0 ? <p className="hint">{t("No activity yet. Bills, payments, reminders and promises will appear here.")}</p> : <ol className="timeline">
          {p.events.map((e, n) => <li key={n}>
            <Icon name={EVENTS[e.kind][1]} size={16}/>
            <div><strong>{say(EVENTS[e.kind][0])}{e.amount !== null && ` · ${inr(e.amount)}`}</strong>
              <div className="hint">{[say(e.detail), e.bill].filter(Boolean).join(" · ")}</div></div>
            <time dateTime={e.at.replace(" ", "T")}>{say(when(e.at))}</time>
          </li>)}
        </ol>}
      {p.moreEvents && <p className="hint">{t("Showing the latest {n} entries.", { n: p.events.length })}</p>}
    </>
  );
}
