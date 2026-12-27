"use client";
import Link from "next/link";
import { useState } from "react";
import { Scene, WAITS } from "@/components/scene/Scene";
import { inr } from "@/lib/format";
import { publicTranslator } from "@/lib/i18nPublic";
import { SAMPLE_BUYERS, SAMPLE_SELLER } from "@/lib/sample";
import { LANGS, type Lang } from "../../../../packages/core/src/words";
import css from "./phone.module.css";

/** What a made-up buyer sees on their phone. Without `onPay` it is a picture, and Pay leads to the sample. */
export function SamplePhone({ who, lang: first, unconfirmed, onPay, onConfirm }: { who: string; lang: Lang; unconfirmed?: boolean; onPay?: () => void; onConfirm?: () => void }) {
  const [lang, setLang] = useState(first);
  const t = publicTranslator(lang), b = SAMPLE_BUYERS.find((x) => x.id === who)!;
  const pay = t("Pay {amount}", { amount: inr(b.amount) });
  return <div className={css.phone} lang={lang}>
    <Scene className={css.scene} gone={[6]} at={WAITS} numbers={[]}/>
    {!unconfirmed && <div className={css.langs} role="group" aria-label={t("Language of the message")}>{(Object.keys(LANGS) as Lang[]).map((l) =>
      <button key={l} type="button" lang={l} aria-pressed={l === lang} onClick={() => setLang(l)}>{LANGS[l]}</button>)}</div>}
    <p className={css.from}>{t("Payment request from")}<b>{SAMPLE_SELLER}</b></p>
    <p className={css.amount}>{inr(b.amount)}</p>
    {unconfirmed ? <>
      <p className={css.late}>{t("Payment not confirmed yet")}</p>
      <p className={css.small}>{t("The bill stays open until the payment company confirms.")}</p>
      <button type="button" className={`button next ${css.go}`} autoFocus onClick={onConfirm}>{t("Confirm the practice payment")}</button>
    </> : <>
      <p><span className={css.late}>{t("{n} days overdue", { n: b.late })}</span><br/><span className={css.small}>{t("Bill")} {b.bill}</span></p>
      {onPay ? <button type="button" className={`button next ${css.go}`} autoFocus onClick={onPay}>{pay}</button> : <Link className={`button ${css.go}`} href="/sample">{pay}</Link>}
    </>}
  </div>;
}
