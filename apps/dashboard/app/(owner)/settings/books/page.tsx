import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Only } from "@/components/Only";
import { day } from "@/components/owner";
import { inrExact, ist, istToday } from "@/lib/format";
import type { Key } from "@/lib/i18n";
import { getLabels } from "@/lib/lang";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import type { BooksPage } from "@/lib/ownerTypes";

type Books = NonNullable<BooksPage["books"]>;
type Difference = NonNullable<Books["latest"]>["differences"][number];
const NAME: Record<Books["source"], Key> = { tally: "Tally", zoho: "Zoho Books", practice: "Practice books" };
const PROBLEM: Record<NonNullable<Books["problem"]>, Key> = {
  access: "Zoho Books no longer gives access. Connect it again.", busy: "Zoho Books asked us to wait. We try again later.", unreachable: "Zoho Books could not be reached. We try again later.",
  unreadable: "The answer could not be read. Nothing was changed.", empty: "No bills came back. Check that the right company is open. Nothing was changed.", too_many: "There are more than 10,000 bills. Upload a file for a shorter period.",
};
const WHY: Record<Difference["kind"], Key> = {
  details: "The dates or the total are different.", received: "Money was recorded here and in your books. Check that the same payment is not counted twice.",
  "paid-here": "Paid here, still open in your books. Enter the payment there.", buyer: "Your books have this number for another buyer.",
  missing: "No longer in the list from your books. It may be paid, or deleted there.", renumbered: "Your books now have another number for this bill.",
};
const SHOWN = 50;

const back = (q: string) => { revalidatePath("/", "layout"); redirect(`/settings/books?${q}`); };
const say = (r: { ok: boolean; message?: string }, done: string) => back(r.ok ? `done=${done}` : `error=${encodeURIComponent(r.message ?? "Try again.")}`);
const text = (fd: FormData, k: string) => String(fd.get(k) ?? "");

async function connectZoho() {
  "use server";
  const r = await ownerPost<{ url: string }>("/api/owner/books/zoho", {});
  if (r.ok && r.data) redirect(r.data.url);
  say(r, "");
}
async function choose(fd: FormData) { "use server"; say(await ownerPost("/api/owner/books/zoho/choose", { id: text(fd, "id") }), "connected"); }
async function practice() { "use server"; say(await ownerPost("/api/owner/books/practice", {}), "connected"); }
async function readNow(fd: FormData) {
  "use server";
  const r = await ownerPost<{ result: object | null }>("/api/owner/books/read", { source: text(fd, "source") });
  if (r.ok && !r.data?.result) back(""); // it could not be read: the page itself says why
  say(r, "read");
}
async function approve(fd: FormData) { "use server"; say(await ownerPost("/api/owner/books/approve", { source: text(fd, "source") }), "approved"); }
async function pause(fd: FormData) { "use server"; const paused = text(fd, "paused") === "true"; say(await ownerPost("/api/owner/books/pause", { source: text(fd, "source"), paused }), paused ? "paused" : "resumed"); }
async function disconnect(fd: FormData) { "use server"; say(await ownerPost("/api/owner/books/disconnect", { source: text(fd, "source") }), "disconnected"); }
async function settle(fd: FormData) {
  "use server";
  const paidOn = text(fd, "paidOn");
  const choice = text(fd, "choice");
  say(await ownerPost("/api/owner/books/settle", { source: text(fd, "source"), sourceId: text(fd, "sourceId"), mark: text(fd, "mark"), choice, ...(choice === "mark-paid" ? { paidOn } : {}) }), "settled");
}

const DONE: Record<string, Key> = {
  connected: "Connected.", read: "Your books were read.", approved: "Saved. New bills and payments are added by themselves from now on.", paused: "Paused. Nothing is read until you resume.",
  resumed: "Reading your books again.", disconnected: "Disconnected. The bills already here stay.", settled: "Done.",
};

export default async function BooksPageView({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const [{ books: b, zoho, practice: demo }, { lang, t, say: words }, sp] = await Promise.all([ownerGet<BooksPage>("/api/owner/books"), getLabels(), searchParams]);
  const time = (iso: string) => words(`${ist(iso)} IST`);
  const source = b && <input type="hidden" name="source" value={b.source}/>;
  const latest = b?.latest;
  const tallyForm = (label: Key, company?: string) => <form action="/settings/books/tally" method="post" className="account-form">
    <label>{t("Company name, exactly as in Tally")}<input name="company" required maxLength={200} defaultValue={company} autoComplete="off"/></label>
    <button type="submit" className={company ? "ghost" : undefined}>{t(label)}</button></form>;
  const steps = <ol>
    <li>{t("In TallyPrime, press F1, then Settings, then Advanced Configuration. Turn on the HTTP server with port 9000.")}</li>
    <li>{t("Save the helper file on the computer where Tally runs. It works on Windows 10 and 11. Keep it private: it holds a key that can add bills to your account.")}</li>
    <li>{t("With your company open in Tally, double-click the file. Do this whenever you want to send new bills, or add it to Windows Task Scheduler with /quiet to run every day.")}</li>
  </ol>;

  return <>
    <p className="crumb"><Link href="/settings">{t("Settings")}</Link> / {t("Your books")}</p>
    <div className="topbar"><div><h1>{t("Your books")}</h1><p className="sub">{t("Bring in bills from Tally or Zoho Books without uploading a file each week. Rinmukti only reads. It never changes your books.")}</p></div></div>
    {sp.error && <div role="alert" className="banner critical">{words(sp.error)}</div>}
    {sp.done && DONE[sp.done] && <div role="status" className="banner good">{t(DONE[sp.done]!)}</div>}

    {!b && <Only may="rulesWrite" locked>
      <ul className="connections">
        <li className="card"><h2>{t("Tally")}</h2>
          <p>{t("Tally runs on your own computer, so a small file there sends your unpaid bills to Rinmukti.")}</p>{steps}{tallyForm("Download the helper file")}</li>
        <li className="card"><h2>{t("Zoho Books")}</h2>
          <p>{t("Sign in to Zoho and allow reading. Your bills are then read every 6 hours.")}</p>
          {zoho ? <form action={connectZoho} style={{ marginTop: 14 }}><button type="submit">{t("Connect Zoho Books")}</button></form> : <p className="hint">{t("Not available on this server yet.")}</p>}</li>
        {demo && <li className="card"><h2>{t("Practice books")}</h2>
          <p>{t("Made-up books for this demo business, to see how it works. No account is needed.")}</p>
          <form action={practice} style={{ marginTop: 14 }}><button type="submit" className="ghost">{t("Try practice books")}</button></form></li>}
      </ul>
      <p>{t("Prefer a file?")} <Link href="/upload">{t("Upload bills")}</Link></p>
    </Only>}

    {b?.choices && <form action={choose} className="card account-form" style={{ maxWidth: 460 }}>
      <label>{t("Which organization is this business?")}<select name="id" required>{b.choices.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <button type="submit">{t("Use this one")}</button></form>}

    {b && !b.choices && <>
      <section className="card">
        <div className="section-title"><h2>{t(NAME[b.source])}{b.source !== "practice" && b.account ? `: ${b.account}` : ""}</h2>
          <span className={`status ${b.problem ? "critical" : b.paused ? "off" : b.approved ? "good" : "warning"}`}><span className="dot" aria-hidden/>{t(b.problem ? "Needs attention" : b.paused ? "Paused" : b.approved ? "Connected" : latest ? "Waiting for your check" : "Waiting for the first bills")}</span></div>
        {b.source === "practice" && <p className="hint">{t("Practice. These books are made up.")}</p>}
        {b.problem && <p role="alert">{t(b.source === "tally" && b.problem === "access" ? "The helper file stopped working because an owner's PIN or access changed. Download a new one below." : b.source === "zoho" && b.problem === "empty" ? "Zoho Books has no issued invoices for this organization. Drafts are not read. Nothing was changed." : PROBLEM[b.problem])}</p>}
        <p>{b.readAt ? t("Last complete read: {time}. {n} bills.", { time: time(b.readAt), n: latest?.bills ?? 0 }) : t("Nothing has been read yet.")}{b.problem && b.triedAt && <> {t("Last try: {time}.", { time: time(b.triedAt) })}</>}</p>
        {b.source === "tally" && <details><summary>{t("How to send bills from Tally")}</summary>{steps}<p className="hint">{t("Lost the file? A new one stops the old one.")}</p><Only may="rulesWrite">{tallyForm("Download a new helper file", b.account ?? "")}</Only></details>}
        <div className="book-choice">
          {b.source !== "tally" && !b.paused && b.problem !== "access" && <form action={readNow}>{source}<button type="submit" className={latest ? "ghost" : undefined}>{t("Read my books now")}</button></form>}
          <Only may="rulesWrite">
            {b.source === "zoho" && b.problem === "access" && <form action={connectZoho}><button type="submit">{t("Connect again")}</button></form>}
            <form action={pause}>{source}<input type="hidden" name="paused" value={String(!b.paused)}/><button type="submit" className="ghost">{t(b.paused ? "Resume" : "Pause")}</button></form>
            <form action={disconnect}>{source}<button type="submit" className="ghost danger">{t("Disconnect")}</button></form>
          </Only>
        </div>
        <p className="hint">{t("Disconnecting removes the access and keeps the bills already here. You can always upload a file instead.")}</p>
      </section>

      {latest && !b.approved && <section className="card" style={{ marginTop: 16 }}>
        <h2>{t("Check the first import")}</h2>
        <p>{t("Nothing is saved yet. Your books say buyers owe {amount} on these bills. Compare this with the total in your books.", { amount: inrExact(latest.owedInBooks) })}</p>
        <dl className="stored">{([[t("New bills"), latest.fresh], [t("Payments to add"), latest.paid], [t("Already the same"), latest.same], [t("To look at"), latest.differences.length], [t("Left out"), latest.rejected.length]] as const)
          .map(([name, n]) => <div key={name}><dt>{name}</dt><dd>{n.toLocaleString("en-IN")}</dd></div>)}</dl>
        {latest.sample.length > 0 && <ul className="plain">{latest.sample.map((s) => <li key={s.number}><strong>{s.number}</strong> · {s.buyerName} · {t("{amount} owed", { amount: inrExact(s.owed) })} · {t("due {date}", { date: day(s.due, lang) })}</li>)}</ul>}
        <form action={approve} style={{ marginTop: 14 }}>{source}<button type="submit">{t("This is right, save them")}</button></form>
        <p className="hint">{t("After this, new bills and payments in your books are added by themselves. Anything that disagrees with a change you made here waits for you.")}</p>
      </section>}

      {latest && b.approved && <>
        <h2 className="account-head">{t("To look at")}</h2>
        {!latest.differences.length ? <p>{t("Nothing. Your books and Rinmukti agree.")}</p> : <ul className="book-differences">{latest.differences.slice(0, SHOWN).map((d) => <li key={d.sourceId} className="card">
          <h3><Link href={`/receivables/${d.billId}`}>{d.number}</Link> · {d.buyerName}</h3>
          <p>{t(WHY[d.kind])}</p>
          <dl className="pairs">
            <div><dt>{t("Here")}</dt><dd>{t("Total {total}, {owed} owed, due {date}", { total: inrExact(d.here.amount), owed: inrExact(d.here.owed), date: day(d.here.due, lang) })}</dd></div>
            <div><dt>{t("In your books")}</dt><dd>{!d.books ? t("Not in the list") : <>{d.kind === "renumbered" && <>{d.books.number}. </>}{d.kind === "buyer" && <>{d.books.buyerName}. </>}
              {d.books.total === null ? t("{owed} owed, due {date}", { owed: inrExact(d.books.owed), date: day(d.books.due, lang) }) : t("Total {total}, {owed} owed, due {date}", { total: inrExact(d.books.total), owed: inrExact(d.books.owed), date: day(d.books.due, lang) })}</>}</dd></div>
          </dl>
          <form action={settle} className="book-choice">{source}<input type="hidden" name="sourceId" value={d.sourceId}/><input type="hidden" name="mark" value={d.mark}/>
            {d.can === "mark-paid" && <label>{t("Paid on")}<input type="date" name="paidOn" defaultValue={istToday()} min={d.here.date} max={istToday()}/></label>}
            {d.can && <button type="submit" name="choice" value={d.can}>{t(d.can === "use-books" ? "Use the figures from my books" : "It was paid in full")}</button>}
            <button type="submit" name="choice" value="keep" className="ghost">{t("Leave it as it is here")}</button></form>
        </li>)}</ul>}
        {latest.differences.length > SHOWN && <p className="hint">{t("The first {n} are shown.", { n: SHOWN })}</p>}
      </>}

      {latest && latest.rejected.length > 0 && <details style={{ marginTop: 16 }}><summary>{t("{n} left out, with the reason", { n: latest.rejected.length })}</summary>
        <ul>{latest.rejected.slice(0, SHOWN).map((r, i) => <li key={i}><strong>{r.number || "?"}</strong> {r.buyerName}: {words(r.reason)}</li>)}</ul></details>}
    </>}
  </>;
}
