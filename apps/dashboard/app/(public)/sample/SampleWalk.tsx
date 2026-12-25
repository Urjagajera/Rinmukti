"use client";

import Link from "next/link";
import { useEffect, useReducer, useRef, useState } from "react";
import { inr } from "@/lib/format";
import { LANGS, type Lang } from "@/lib/i18n";
import { publicTranslator, type PublicKey } from "@/lib/i18nPublic";
import { SAMPLE_SELLER, SAMPLE_START, samplePaid, sampleStep, type SampleBill, type SampleState } from "@/lib/sample";
import { renderReminderMessage } from "../../../../../packages/core/src/invoiceReminders";

const STEPS: Array<[SampleState["step"], PublicKey]> = [[1, "Your bills"], [2, "The reminder"], [3, "What the buyer sees"], [4, "Back in your books"]];
const BAND = { HIGH: ["critical", "Likely late"], MEDIUM: ["warning", "Watch"], LOW: ["good", "On track"] } as const;
const PART = 100_000;

/** The guided sample. Everything stays in this component: it makes no request, and a reload or "Start again" clears it. */
export function SampleWalk({ lang, today, todayText, bills }: { lang: Lang; today: string; todayText: string; bills: Array<SampleBill & { dueText: string }> }) {
  const t = publicTranslator(lang);
  const bill = bills[0]!;
  const [s, act] = useReducer(sampleStep(bill.amount), SAMPLE_START);
  const [picked, pick] = useState(bill.number);
  const [messageLang, setMessageLang] = useState<Lang>(lang);
  const [tone, setTone] = useState<"FRIENDLY" | "FIRM">("FRIENDLY");
  const [cleared, setCleared] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef(s.step);

  const left = bill.amount - samplePaid(s);
  const chosen = bills.find((b) => b.number === picked) ?? bill;
  const owed = left + bills.slice(1).reduce((n, b) => n + b.amount, 0);
  const last = s.receipts.at(-1);

  // A new step starts at its heading, for the eye and for a screen reader.
  useEffect(() => {
    if (shown.current === s.step) return;
    shown.current = s.step;
    heading.current?.focus();
  }, [s.step]);

  const go = (step: SampleState["step"]) => { setCleared(false); act({ do: "go", step }); };
  const reset = () => { act({ do: "reset" }); pick(bill.number); setMessageLang(lang); setTone("FRIENDLY"); setCleared(true); };
  const status = (b: SampleBill) => b === bill && left === 0 ? <span className="status good"><span className="dot" aria-hidden/>{t("Paid")}</span>
    : b === bill && left < b.amount ? <span className="status warning"><span className="dot" aria-hidden/>{t("Part paid")}</span>
    : <span className={`status ${BAND[b.band][0]}`}><span className="dot" aria-hidden/>{t(BAND[b.band][1])}</span>;

  return <div className="sample">
    <div className="sample-top">
      <h1>{t("Sample business")}</h1>
      <button type="button" className="ghost" onClick={reset}>{t("Start again")}</button>
      <p>{t("This runs only in your browser. Nothing is sent, charged or saved.")}</p>
    </div>
    <p className="sr-only" role="status">{cleared ? t("The sample is back at the start.") : ""}</p>
    <nav aria-label={t("Steps")}><ol className="steps">{STEPS.map(([n, name]) =>
      <li key={n}><button type="button" aria-current={s.step === n ? "step" : undefined} onClick={() => go(n)}><b>{n}</b><span>{t(name)}</span></button></li>)}</ol></nav>

    <section className="sample-step">
      <h2 ref={heading} tabIndex={-1}>{t(STEPS[s.step - 1]![1])}</h2>

      {s.step === 1 && <>
        <p>{t("You sell cloth in Surat. Three buyers owe you {amount}. Who needs you first?", { amount: inr(bills.reduce((n, b) => n + b.amount, 0)) })}</p>
        <div className="sample-split">
          <ul className="sample-bills">{bills.map((b) => <li key={b.number}>
            <button type="button" aria-pressed={b.number === picked} onClick={() => pick(b.number)}>
              <span><strong>{b.buyer}</strong><small>{b.daysToDue < 0 ? t("{n} days overdue", { n: -b.daysToDue }) : t("Due in {n} days", { n: b.daysToDue })}</small></span>
              <span><strong>{inr(b === bill ? left : b.amount)}</strong>{status(b)}</span>
            </button></li>)}</ul>
          <div className="why" aria-live="polite">
            <h3>{chosen.buyer}</h3>
            <p className="hint">{t("Bill")} {chosen.number} · {t("Due {date}", { date: chosen.dueText })}</p>
            <ul>{chosen.reasons.map((r) => <li key={r.key}>{t(r.key, r.vars)}</li>)}</ul>
            {chosen === bill
              ? <button type="button" onClick={() => go(left ? 2 : 4)}>{left ? t("Write a reminder to {name}", { name: bill.buyer }) : t("See your books")}</button>
              : <p className="hint">{t("Nothing to do for this bill yet. Try the one that is overdue.")}</p>}
          </div>
        </div>
        <p className="hint">{t("Choose a buyer to see why.")} {t("All names and amounts on this page are made up.")}</p>
      </>}

      {s.step === 2 && (left === 0 ? <><p>{t("The bill is settled. No more reminders go out for it.")}</p><button type="button" onClick={() => go(4)}>{t("See your books")}</button></> : <>
        <p>{t("Read it before it goes. You choose the language and the tone.")}</p>
        <div className="sample-choices">
          <label>{t("Language of the message")}<select value={messageLang} disabled={s.sent} onChange={(e) => setMessageLang(e.target.value as Lang)}>
            {(Object.keys(LANGS) as Lang[]).map((l) => <option key={l} value={l} lang={l}>{LANGS[l]}</option>)}</select></label>
          <label>{t("Tone")}<select value={tone} disabled={s.sent} onChange={(e) => setTone(e.target.value as typeof tone)}>
            <option value="FRIENDLY">{t("Polite")}</option><option value="FIRM">{t("Firm")}</option></select></label>
        </div>
        <h3>{t("Message to {name}", { name: bill.buyer })}</h3>
        <p className="sample-message" lang={messageLang}>{renderReminderMessage({
          language: messageLang, tone, contactName: null, buyerName: bill.buyer, sellerName: SAMPLE_SELLER, asOf: today,
          invoices: [{ number: bill.number, outstanding: left, dueDate: bill.dueOn }], payUrl: "https://example.com/pay", statutory: { msmed: false, s43bh: false },
        })}</p>
        <div role="status">{s.sent && <div className="banner warning"><strong>{t("Simulated. Nobody received this message.")}</strong> {t("With real email, this line would say whether it reached the buyer’s mail server.")}</div>}</div>
        {s.sent ? <button type="button" onClick={() => go(3)}>{t("Open the buyer’s link")}</button>
          : <button type="button" onClick={() => act({ do: "send" })}>{t("Send it in the sample")}</button>}
      </>)}

      {s.step === 3 && <>
        <p>{t("Now you are the buyer, on a phone. Pay all of it, or a part.")}</p>
        <div className="phone">
          <p>{t("Payment request from")}<strong>{SAMPLE_SELLER}</strong></p>
          <p className="phone-bill"><span>{t("Bill")} {bill.number}</span><span>{t("Due {date}", { date: bill.dueText })}</span></p>
          <p className="phone-amount">{left ? inr(left) : t("Paid")}</p>
          {s.paying !== null ? <div className="banner warning" role="status">
              <strong>{t("Payment not confirmed yet")}</strong>
              <p>{t("The bill stays open until the payment company confirms. In the sample, you play that part.")}</p>
              <button type="button" autoFocus onClick={() => act({ do: "confirm" })}>{t("Confirm the practice payment")}</button>
            </div>
            : left > 0 && <>
              <button type="button" onClick={() => act({ do: "pay", amount: left })}>{t("Pay {amount}", { amount: inr(left) })}</button>
              {left > PART && <button type="button" className="ghost" onClick={() => act({ do: "pay", amount: PART })}>{t("Pay {amount}", { amount: inr(PART) })}</button>}
              <p className="hint">{t("Practice payment. No money moves.")}</p>
            </>}
          <div role="status">{s.paying === null && last && <p className="banner good"><strong>{t("Payment confirmed")}</strong> {inr(last.amount)} · {t("Receipt {no}", { no: last.no })}</p>}</div>
        </div>
        {last && s.paying === null && <button type="button" autoFocus onClick={() => go(4)}>{t("See your books")}</button>}
      </>}

      {s.step === 4 && (!last ? <><p>{t("No payment yet. Go back to step 3 and pay as the buyer.")}</p><button type="button" onClick={() => go(3)}>{t("What the buyer sees")}</button></> : <>
        <p>{left ? t("{amount} is still open on this bill, so reminders go on for that part only.", { amount: inr(left) }) : t("The bill is settled. No more reminders go out for it.")}</p>
        <dl className="sample-totals">
          <div><dt>{t("Received")}</dt><dd>{inr(samplePaid(s))}</dd></div>
          <div><dt>{t("Still owed to you")}</dt><dd>{inr(owed)}</dd></div>
        </dl>
        {s.receipts.map((r) => <details key={r.no} className="receipt" open={r === last}>
          <summary>{t("Receipt {no}", { no: r.no })}: {inr(r.amount)}</summary>
          <dl>
            <div><dt>{t("Paid by")}</dt><dd>{bill.buyer}</dd></div><div><dt>{t("Paid to")}</dt><dd>{SAMPLE_SELLER}</dd></div>
            <div><dt>{t("For bill")}</dt><dd>{bill.number}</dd></div><div><dt>{t("Date")}</dt><dd>{todayText}</dd></div>
          </dl>
          <p className="hint">{t("Sample receipt. Not proof of any payment.")}</p>
        </details>)}
        <div className="sample-end">
          <h3>{t("That is the whole job: see it, ask politely, get paid, find the proof.")}</h3>
          <p>{t("To use your own bills, start with a file from your books. It is checked before anything is saved.")}</p>
          <div className="intro-actions"><Link className="button" href="/login">{t("Sign in")}</Link><Link className="button ghost" href="/help">{t("Help")}</Link></div>
        </div>
      </>)}
    </section>
  </div>;
}
