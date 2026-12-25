import { Only } from "@/components/Only";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { BandStatus, day, DueTag } from "@/components/owner";
import { Icon, type SymbolName } from "@/components/Icon";
import { inr } from "@/lib/format";
import { mayI } from "@/lib/me";
import { HistoryAccess, type MadeCode } from "./HistoryAccess";
import { revalidatePath } from "next/cache";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import { LANG_LABEL, STATUS_LABEL } from "@/lib/ownerTypes";
import type { BuyerProfile } from "../../../../../../packages/db/src/buyerProfile";
import type { BuyerAccessRow } from "../../../../../../packages/db/src/buyerAccess";

const EVENTS: Record<BuyerProfile["events"][number]["kind"], [string, SymbolName]> = {
  bill: ["Bill issued", "bill"], payment: ["Payment", "received"], reminder: ["Reminder", "chat"], call: ["Call", "phone"],
  whatsapp: ["WhatsApp conversation, simulated", "chat"], task: ["You followed up", "people"], promise: ["Promised a date", "calendar"],
  promise_result: ["Promise", "calendar"], plan: ["Installment plan", "calendar"], dispute: ["Dispute raised", "flag"],
  dispute_resolved: ["Dispute resolved", "flag"],
};

/** "24 Dec 2026, 12:00" from the API's IST text. */
const when = (at: string) =>
  new Date(`${at.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) +
  (at.length > 10 ? `, ${at.slice(11)}` : "");

async function saveEmail(code: string, fd: FormData) {
  "use server";
  const r = await ownerPost(`/api/owner/buyers/${encodeURIComponent(code)}/contact`, { email: String(fd.get("email") ?? "") });
  revalidatePath("/", "layout");
  redirect(`/buyers/${encodeURIComponent(code)}?email=${r.ok ? "saved" : "wrong"}`);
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

export default async function BuyerPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ email?: string }> }) {
  const { email: saved } = await searchParams;
  const code = decodeURIComponent((await params).code);
  if (!/^[A-Za-z0-9_-]{1,30}$/.test(code)) notFound();
  const p = await ownerGet<Omit<BuyerProfile, "credit"> & { credit: BuyerProfile["credit"] | null }>(`/api/owner/buyers/${code}`);
  const b = p.buyer;
  const access = (await mayI("collect")) ? (await ownerGet<{ access: BuyerAccessRow[] }>(`/api/owner/buyers/${code}/access`)).access : null;
  const promised = p.bills.filter((i) => i.promisedOn);
  const disputed = p.bills.filter((i) => i.status === "disputed");
  return (
    <>
      <p className="crumb"><Link href="/buyers">Buyers</Link> / {b.code}</p>
      <div className="topbar">
        <div>
          <h1>{b.name}</h1>
          <p className="sub">
            {[b.city, b.contact, LANG_LABEL[b.language] ?? b.language].filter(Boolean).join(" · ")}
            {" · "}{b.optedOut ? "Reminders stopped" : b.whatsappOptIn ? "Reminders by WhatsApp" : "Reminders by SMS"}
          </p>
        </div>
        <div className="quick">
          {b.phone ? <a className="button ghost" href={`tel:${b.phone}`}><Icon name="phone"/>{b.phone}</a>
            : <Link className="button ghost" href="/buyers">Add phone</Link>}
          <Link className="button ghost" href={`/statements?buyer=${encodeURIComponent(b.code)}`}><Icon name="file"/>Statement</Link>
          <Only may="bills"><Link className="button" href={`/receivables/new?buyer=${encodeURIComponent(b.code)}`}><Icon name="bill"/>Add bill</Link></Only>
        </div>
      </div>

      <Only may="contacts"><details className="contact" open={saved === "wrong"}>
        <summary>{b.email ? `Email: ${b.email}` : "No email address. Add one to send reminders by email."}</summary>
        <form action={saveEmail.bind(null, b.code)}>
          <input type="email" name="email" required maxLength={200} defaultValue={b.email ?? ""} aria-label={`Email address of ${b.name}`} />
          <button className="ghost" type="submit">Save</button>
        </form>
      </details></Only>
      {access && <HistoryAccess buyer={b.name} access={access} make={makeCode.bind(null, b.code)} end={endAccess.bind(null, b.code)} />}
      {saved === "saved" && <div role="status" className="banner good">Email address saved.</div>}
      {saved === "wrong" && <div role="alert" className="banner critical">Enter a full email address, such as name@business.in.</div>}

      <dl className="facts">
        <div><dt>Owed</dt><dd><b>{inr(p.outstanding)}</b><span>{p.bills.length} unpaid {p.bills.length === 1 ? "bill" : "bills"}</span></dd></div>
        <div><dt>Overdue</dt><dd><b>{inr(p.overdue)}</b><span>Past the due date</span></dd></div>
        {p.credit && <><div><dt>Credit score</dt><dd><b>{p.credit.score ?? "—"}</b><span>{p.credit.score === null ? "Limited history" : "Out of 100"}</span></dd></div>
        <div><dt>Credit limit</dt><dd><b>{p.credit.limit === null ? "—" : inr(p.credit.limit)}</b>
          <span><Link href={`/credit?buyer=${encodeURIComponent(b.code)}`}>Review credit</Link></span></dd></div></>}
      </dl>

      {p.credit && p.credit.warnings.length > 0 && <div className="banner warning">
        <strong>Credit warnings</strong>
        <ul>{p.credit.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
      </div>}
      {disputed.length > 0 && <div className="banner"><Link href="/disputes">{disputed.length} {disputed.length === 1 ? "bill is" : "bills are"} in dispute</Link>. Collection is on hold for {disputed.length === 1 ? "it" : "them"}.</div>}
      {promised.length > 0 && <div className="banner good">Promised: {promised.map((i) => `${i.invoiceNumber} by ${day(i.promisedOn)}`).join(", ")}.</div>}

      <h2>Unpaid bills</h2>
      <div className="sheet records">
        <table>
          <thead><tr><th>Bill</th><th className="num">Owed</th><th>Due</th><th>Risk</th><th>Expected</th></tr></thead>
          <tbody>
            {p.bills.map((i) => <tr key={i.invoiceId}>
              <td data-label="Bill"><Link href={`/receivables/${i.invoiceId}`}>{i.invoiceNumber}</Link><div className="hint">{STATUS_LABEL[i.status] ?? i.status}</div></td>
              <td data-label="Owed" className="num">{inr(i.outstanding)}</td>
              <td data-label="Due">{day(i.dueDate)} <DueTag daysToDue={i.daysToDue}/></td>
              <td data-label="Risk"><BandStatus band={i.band} isNew={i.newBuyer}/></td>
              <td data-label="Expected">{day(i.expectedPayDate)}</td>
            </tr>)}
            {p.bills.length === 0 && <tr><td colSpan={5} className="hint">Nothing owed. {b.paidBills > 0 && `${b.paidBills} ${b.paidBills === 1 ? "bill" : "bills"} paid so far.`}</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="section-title" style={{ marginTop: 28 }}><h2>Activity</h2><Link href={`/activity/reminders?q=${encodeURIComponent(b.code)}`}>Did they get my reminders?</Link></div>
      {p.events.length === 0 ? <p className="hint">No activity yet. Bills, payments, reminders and promises will appear here.</p> :
        <ol className="timeline">
          {p.events.map((e, n) => <li key={n}>
            <Icon name={EVENTS[e.kind][1]} size={16}/>
            <div><strong>{EVENTS[e.kind][0]}{e.amount !== null && ` · ${inr(e.amount)}`}</strong>
              <div className="hint">{[e.detail, e.bill].filter(Boolean).join(" · ")}</div></div>
            <time dateTime={e.at.replace(" ", "T")}>{when(e.at)}</time>
          </li>)}
        </ol>}
      {p.moreEvents && <p className="hint">Showing the latest {p.events.length} entries.</p>}
    </>
  );
}
