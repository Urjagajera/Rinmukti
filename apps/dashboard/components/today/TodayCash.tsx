"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLabels } from "@/components/LabelsProvider";
import { CROSSED, Scene, WAITS } from "@/components/scene/Scene";
import { CashThreads } from "@/components/threads/CashThreads";
import { cashStory, cashWords, threadWords } from "@/lib/cashWords";
import { inr } from "@/lib/format";
import type { CashForecast, CashView, OwnerTask } from "@/lib/ownerTypes";
import { toThreads } from "@/lib/threads";
import { CashHead, CashTable, STAGE } from "./CashParts";
import css from "./today.module.css";

/** How to reach a buyer who could close the gap. `whatsapp` is there only for buyers on the Calls list. */
export interface Contact { phone: string | null; whatsapp?: OwnerTask["whatsapp"] }

const LOOK_EVERY_MS = 15_000;
/** What has to change before the page is worth loading again. */
const facts = (f: CashForecast) => JSON.stringify([f.today, f.level, f.startBalance, f.shortfall]);

/** Today's answer: is there enough cash, and if not, by when, how much, and who can close the gap. */
export function TodayCash({ f, contacts, mayCollect, numbers }: { f: CashForecast; contacts: Record<string, Contact>; mayCollect: boolean; /** For the water. */ numbers: number[] }) {
  const { lang, t } = useLabels();
  const c = cashWords(lang), router = useRouter();
  const [picked, setPicked] = useState<string | null>(null);
  const [startedShort] = useState(f.level !== "ok");
  const s = f.shortfall;
  // Fresh figures may arrive while the owner is choosing. The choice stays, unless that buyer can no longer help.
  const buyer = s?.canHelp.find((b) => b.buyerCode === picked) ?? null;
  const who = buyer?.buyerCode ?? null;
  const input = useMemo(() => s && toThreads(s, f.startBalance, f.keepAtLeast, threadWords(f.today, lang)), [s, f, lang]);
  const labels = { sources: c("Money you’ll have"), bills: c("What you must pay"), helpers: c("Who could pay"), missing: c("still missing"), left: c("left over") };

  // While there is a gap, watch for the payment that closes it. The page is loaded again only when a figure has changed.
  const seen = useRef("");
  useEffect(() => { seen.current = facts(f); }, [f]);
  const short = s !== null;
  useEffect(() => {
    if (!short) return;
    const timer = setInterval(async () => {
      if (document.visibilityState !== "visible") return;
      const now: CashView | null = await fetch("/cash/now").then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (now?.forecast && facts(now.forecast) !== seen.current) router.refresh();
    }, LOOK_EVERY_MS);
    return () => clearInterval(timer);
  }, [short, router]);

  const contact = who ? contacts[who] : undefined;
  const blocked = contact?.whatsapp && "blocked" in contact.whatsapp ? contact.whatsapp.blocked : null;
  const rest = (s?.canHelp.length ?? 0) - 5;
  const first = s?.canHelp[0];

  return <section className={css.today} data-tour="cash">
    <CashHead {...cashStory(f, { who, closed: startedShort }, lang)}/>
    {s && input && <>
      <CashThreads input={input} look={{ moment: "ask", who, joined: who !== null }} labels={labels} height={STAGE} onPick={(id) => setPicked((now) => (now === id ? null : id))}/>
      {first && <div className={css.actions}>
        {buyer ? <>
          <p><b>{buyer.buyerName}</b><small>{inr(buyer.amount)}, {threadWords(f.today, lang).late(buyer.oldestDue)}, {buyer.bills === 1 ? t("1 bill") : t("{n} bills", { n: buyer.bills })}</small>
            {mayCollect && blocked === "opted_out" && <small>{t("This buyer asked to stop messages, so WhatsApp is not offered. A call is still possible.")}</small>}
            {mayCollect && blocked === "no_consent" && <small>{t("No WhatsApp button: this buyer has not agreed to WhatsApp. If they have, record it under Buyers.")}</small>}
          </p>
          <div>
            {mayCollect && (contact?.phone ? <a className="button" href={`tel:${contact.phone}`}>{t("Call {name}", { name: buyer.buyerName })}</a> : <Link className="button" href="/buyers">{t("Add a phone number for {name}", { name: buyer.buyerName })}</Link>)}
            {mayCollect && contact?.whatsapp && "url" in contact.whatsapp && <a className="button ghost" href={contact.whatsapp.url} target="_blank" rel="noreferrer">{t("Send on WhatsApp")}</a>}
            <Link className={mayCollect ? "button ghost" : "button"} href={`/buyers/${encodeURIComponent(buyer.buyerCode)}`}>{t("Open buyer")}</Link>
            <button type="button" className={`ghost ${css.clear}`} onClick={() => setPicked(null)}>{c("Choose someone else")}</button>
          </div>
        </> : <>
          <p>{c("Tap a buyer, or drag their threads to the gap.")}{rest > 0 && <small><Link href="/receivables?due=overdue">{rest === 1 ? t("1 more buyer could pay") : t("{n} more buyers could pay", { n: rest })}</Link></small>}</p>
          <div><button type="button" onClick={() => setPicked(first.buyerCode)}>{c("Try {name}", { name: first.buyerName })}</button></div>
        </>}
      </div>}
      {!first && <p><Link className="button" href="/cash">{t("See your payments and balance")}</Link></p>}
      <CashTable f={f} lang={lang} href={(code) => `/buyers/${encodeURIComponent(code)}`}/>
    </>}
    <Scene className={css.scene} gone={startedShort || s ? [6] : []} filled={s ? 0 : 1} at={s ? WAITS : CROSSED} numbers={numbers} priority={!s}/>
  </section>;
}

/** Before the first bank balance there is nothing to foresee. */
export function AskBalance({ mayWrite, numbers }: { mayWrite: boolean; numbers: number[] }) {
  const { t } = useLabels();
  return <section className={css.today} data-tour="cash">
    <CashHead title={t(mayWrite ? "How much is in your bank?" : "No bank balance yet")} text={mayWrite ? t("Enter your balance and the payments you must make. Rinmukti then shows the day you run short, and who can fix it.") : t("Once someone enters it, this page shows the day cash runs short.")} more={null}/>
    {mayWrite && <p><Link className="button" href="/cash">{t("Enter your bank balance")}</Link></p>}
    <Scene className={css.scene} gone={[6]} numbers={numbers} priority/>
  </section>;
}
