"use client";
import Link from "next/link";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { CROSSED, Scene, WAITS } from "@/components/scene/Scene";
import { CashThreads } from "@/components/threads/CashThreads";
import { CashHead, CashTable, STAGE } from "@/components/today/CashParts";
import { SamplePhone } from "@/components/today/SamplePhone";
import today from "@/components/today/today.module.css";
import { cashStory, cashWords, threadLabels, threadWords } from "@/lib/cashWords";
import { inr } from "@/lib/format";
import { publicTranslator } from "@/lib/i18nPublic";
import { SAMPLE_BUYERS, SAMPLE_NUMBERS, SAMPLE_SELLER, SAMPLE_START, sampleDueOn, sampleForecast, sampleStep } from "@/lib/sample";
import { toThreads } from "@/lib/threads";
import { renderReminderMessage } from "../../../../../packages/core/src/invoiceReminders";
import { LANGS, type Lang } from "../../../../../packages/core/src/words";
import css from "./sample.module.css";

const byId = (id: string | null | undefined) => SAMPLE_BUYERS.find((b) => b.id === id);

/** The Today screen on made-up books. Everything stays in this component: it makes no request, and a reload clears it. */
export function SampleToday({ lang, date }: { lang: Lang; /** Today in India. */ date: string }) {
  const t = publicTranslator(lang), c = cashWords(lang);
  const [s, act] = useReducer(sampleStep, SAMPLE_START);
  const [messageLang, setMessageLang] = useState<Lang>(lang);
  const [tone, setTone] = useState<"FRIENDLY" | "FIRM">("FRIENDLY");
  const top = useRef<HTMLDivElement>(null), dialog = useRef<HTMLDialogElement>(null);

  const names = useMemo(() => ({ wages: t("Wages"), supplier: t("Main supplier") }), [lang]); // eslint-disable-line react-hooks/exhaustive-deps
  const f = useMemo(() => sampleForecast(date, s.paid, names), [date, s.paid, names]);
  const input = useMemo(() => f.shortfall && toThreads(f.shortfall, f.startBalance, 0, threadWords(date, lang)), [f, date, lang]);
  const buyer = byId(s.who), payer = byId(s.paid.at(-1));

  // Each new stage starts at the headline.
  const shown = useRef(`${s.stage} ${s.paid.length}`);
  useEffect(() => {
    const now = `${s.stage} ${s.paid.length}`;
    if (shown.current !== now) top.current?.scrollIntoView({ block: "start" });
    shown.current = now;
  }, [s.stage, s.paid.length]);

  const story = cashStory(f, { who: s.who, closed: true }, lang);
  const paidLine = payer && t("{name} paid {amount}, and the bill is closed.", { name: payer.name, amount: inr(payer.amount) });
  const head = s.stage === "phone" ? { title: t("Waiting for {name}", { name: buyer!.name }), text: t("This is what they see on their phone. Nothing counts until the payment is confirmed."), more: null }
    : s.stage === "unconfirmed" ? { title: t("Payment not confirmed yet"), text: t("A payment counts only when the payment company confirms it. In the sample, you play that part."), more: null }
    : paidLine && !s.who ? { ...story, text: f.shortfall ? `${paidLine} ${story.text}` : `${paidLine} ${t("No more reminders go out for it.")}` } : story;
  const other = <button type="button" className="ghost" onClick={() => act({ do: "back" })}>{c("Choose someone else")}</button>;

  return <>
    <div className={css.wrap} ref={top}>
      <div className={css.bar}>
        <p><b>{t("Sample business")}</b><br/>{t("This runs only in your browser. Nothing is sent, charged or saved.")}</p>
        {(s.who || s.paid.length > 0) && <button type="button" className="ghost" onClick={() => act({ do: "reset" })}>{t("Start again")}</button>}
      </div>
      <CashHead {...head}/>
      {input && <>
        <CashThreads input={input} labels={threadLabels(lang)} height={STAGE} onPick={(who) => act({ do: "pick", who })}
          look={s.stage === "look" ? { moment: "ask", who: s.who, joined: s.who !== null } : { moment: "phone", who: s.who, joined: false }}
          phone={buyer && s.stage !== "look" && <SamplePhone key={buyer.id} who={buyer.id} lang={messageLang} unconfirmed={s.stage === "unconfirmed"} onPay={() => act({ do: "pay" })} onConfirm={() => act({ do: "confirm" })}/>}/>
        <div className={today.actions} style={s.stage === "look" ? undefined : { position: "static" }}>{/* It would cover the Pay button on a small phone. */}
          {s.stage !== "look" ? <>
            <p>{s.stage === "phone" ? <><b>{t("Simulated. Nobody received this message.")}</b><small>{t("Press Pay on their phone to see what happens.")}</small></> : t("Confirm it on the phone, and watch the gap.")}</p>
            <div>{other}</div>
          </> : buyer ? <>
            <p><b>{buyer.name}</b><small>{inr(buyer.amount)}, {threadWords(date, lang).late(sampleDueOn(date, buyer.id))}, {t("Bill")} {buyer.bill}</small></p>
            <div><button type="button" onClick={() => dialog.current?.showModal()}>{t("Write to {name}", { name: buyer.name })}</button>{other}</div>
          </> : <>
            <p>{c("Tap a buyer, or drag their threads to the gap.")}</p>
            <div><button type="button" className="button next" onClick={() => act({ do: "pick", who: f.shortfall!.canHelp[0]!.buyerCode })}>{c("Try {name}", { name: f.shortfall!.canHelp[0]!.buyerName })}</button></div>
          </>}
        </div>
        <CashTable f={f} lang={lang}/>
      </>}
    </div>
    <Scene className={css.scene} gone={[6]} filled={f.shortfall ? 0 : 1} at={f.shortfall ? WAITS : CROSSED} numbers={SAMPLE_NUMBERS} priority={!f.shortfall}/>
    {!f.shortfall && payer && <div className={`${css.wrap} ${css.after}`}>
      <div>
        <h2>{t("That is the whole job: see the gap, ask one buyer, get paid.")}</h2>
        <p>{t("To use your own bills, start with a file from your books. It is checked before anything is saved.")}</p>
        <div className={css.buttons}><Link className="button" href="/login">{t("Sign in")}</Link><button type="button" className="ghost" onClick={() => act({ do: "reset" })}>{t("Start again")}</button></div>
      </div>
      <section className={css.receipt}>
        <h3>{t("Receipt {no}", { no: `SAMPLE-${s.paid.length}` })}</h3>
        <dl>
          <div><dt>{t("Received")}</dt><dd>{inr(payer.amount)}</dd></div>
          <div><dt>{t("Paid by")}</dt><dd>{payer.name}</dd></div><div><dt>{t("Paid to")}</dt><dd>{SAMPLE_SELLER}</dd></div><div><dt>{t("For bill")}</dt><dd>{payer.bill}</dd></div>
        </dl>
        <p>{t("Sample receipt. Not proof of any payment.")}</p>
      </section>
    </div>}
    <dialog ref={dialog} className={css.dialog} aria-labelledby="message-title">
      {buyer && <>
        <h2 id="message-title">{t("Message to {name}", { name: buyer.name })}</h2>
        <p>{t("Read it before it goes. You choose the language and the tone.")}</p>
        <div className={css.choices}>
          <label>{t("Language of the message")}<select value={messageLang} onChange={(e) => setMessageLang(e.target.value as Lang)}>{(Object.keys(LANGS) as Lang[]).map((l) => <option key={l} value={l} lang={l}>{LANGS[l]}</option>)}</select></label>
          <label>{t("Tone")}<select value={tone} onChange={(e) => setTone(e.target.value as typeof tone)}><option value="FRIENDLY">{t("Polite")}</option><option value="FIRM">{t("Firm")}</option></select></label>
        </div>
        <p className={css.message} lang={messageLang}>{renderReminderMessage({
          language: messageLang, tone, contactName: null, buyerName: buyer.name, sellerName: SAMPLE_SELLER, asOf: date,
          invoices: [{ number: buyer.bill, outstanding: buyer.amount, dueDate: sampleDueOn(date, buyer.id) }], payUrl: "https://example.com/pay", statutory: { msmed: false, s43bh: false },
        })}</p>
        <div className={css.buttons}>
          <button type="button" onClick={() => { dialog.current?.close(); act({ do: "send" }); }}>{t("Send it in the sample")}</button>
          <button type="button" className="ghost" onClick={() => dialog.current?.close()}>{t("Not now")}</button>
        </div>
      </>}
    </dialog>
  </>;
}
