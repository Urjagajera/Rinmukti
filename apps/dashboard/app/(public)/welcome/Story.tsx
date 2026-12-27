"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { CashThreads } from "@/components/threads/CashThreads";
import { TruckLink } from "@/components/TruckLink";
import { SamplePhone } from "@/components/today/SamplePhone";
import { threadLabels, threadWords } from "@/lib/cashWords";
import { inr } from "@/lib/format";
import { publicTranslator } from "@/lib/i18nPublic";
import { SAMPLE_BUYERS, sampleForecast } from "@/lib/sample";
import { toThreads, type Moment } from "@/lib/threads";
import type { Lang } from "../../../../../packages/core/src/words";
import css from "./welcome.module.css";

const MOMENTS: Moment[] = ["have", "sources", "bills", "ask", "phone"];

/** Five short texts and one picture that keeps up with them. The figures are the sample's, from the real forecast. */
export function Story({ lang, date }: { lang: Lang; /** Today in India. */ date: string }) {
  const t = publicTranslator(lang), helper = SAMPLE_BUYERS[0]!;
  const steps = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(0);
  const [who, setWho] = useState<string | null>(null);
  const moment = MOMENTS[step]!;

  const { input, total } = useMemo(() => {
    const f = sampleForecast(date, [], { wages: t("Wages"), supplier: t("Main supplier") });
    const s = f.shortfall!;
    return { input: toThreads(s, f.startBalance, 0, threadWords(date, lang)), total: f.startBalance + s.coming.reduce((n, c) => n + c.amount, 0) };
  }, [date, lang]); // eslint-disable-line react-hooks/exhaustive-deps
  const last = input.bills.at(-1)!, have = last.amount - input.missing;

  // The step is the lowest text that has come far enough up the screen. On a phone the picture takes the top half.
  useEffect(() => {
    const seen = new Set<number>(), all = [...steps.current!.children];
    const watch = new IntersectionObserver((entries) => {
      for (const e of entries) { const i = all.indexOf(e.target); if (e.isIntersecting) seen.add(i); else seen.delete(i); }
      if (seen.size) setStep(Math.max(...seen));
    }, { rootMargin: matchMedia("(max-width:860px)").matches ? "0px 0px -14% 0px" : "0px 0px -40% 0px" });
    all.forEach((a) => watch.observe(a));
    return () => watch.disconnect();
  }, []);
  // First show who could pay, then let the money reach the gap.
  useEffect(() => {
    if (moment !== "ask" && moment !== "phone") { setWho(null); return; }
    const id = setTimeout(() => setWho((w) => w ?? helper.id), moment === "ask" ? 1100 : 0);
    return () => clearTimeout(id);
  }, [moment, helper.id]);

  return <div className={css.story}>
    <div className={css.pin}>
      <CashThreads input={input} labels={threadLabels(lang)} look={{ moment, who, joined: who !== null }} onPick={setWho} height="var(--picture)"
        have={{ amount: have, note: t("what you’ll have by Saturday") }} total={{ amount: total, note: t("in your bank by Friday") }}
        phone={moment === "phone" && <SamplePhone key={who ?? helper.id} who={who ?? helper.id} lang={lang}/>}/>
    </div>
    <div className={css.steps} ref={steps}>
      <article><h2>{t("Say you owe {amount} on Saturday.", { amount: inr(last.amount) })}</h2><p>{t("You’ll have {have}. That’s {missing} too little. Rinmukti tells you days before, not on the day.", { have: inr(have), missing: inr(input.missing) })}</p></article>
      <article><h2>{t("It starts with who will really pay.")}</h2><p>{t("Every buyer has a habit. Rinmukti reads theirs from your past bills and works out the day the money should land, not the day they agreed to.")}</p></article>
      <article><h2>{t("Then your bills take their share.")}</h2><p>{t("Add your wages and suppliers. If the money runs out before a bill is paid, you see the gap and its exact size, days ahead.")}</p></article>
      <article><h2>{t("Someone already owes you enough.")}</h2><p>{t("{name} is {n} days late on {amount}. If they pay by Friday, the gap closes. That’s the one call to make today.", { name: helper.name, n: helper.late, amount: inr(helper.amount) })}</p></article>
      <article><h2>{t("They pay from their phone, in their language.")}</h2><p>{t("Your buyer gets one link, in English, Hindi or Gujarati. The bill counts as paid only when the payment company confirms it.")}</p>
        <div className={css.ways}><TruckLink href="/sample">{t("Close this gap yourself")}</TruckLink></div></article>
    </div>
  </div>;
}
