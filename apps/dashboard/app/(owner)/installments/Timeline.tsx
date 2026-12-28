import { day } from "@/components/owner";
import { inrExact } from "@/lib/format";
import { translator, type Key, type Lang } from "@/lib/i18n";
import type { StepState } from "../../../../../packages/db/src/installments";
import css from "./installments.module.css";

export type Step = { date: string; paise: number; remaining: number; state: StepState };
export const money = (paise: number) => inrExact(paise / 100);
const SIGN: Record<StepState, string> = { paid: "✓", late: "!", next: "", off: "" };

/** From the start of the plan to its last payment. A colour never stands alone: each point also says what it means. */
export function Timeline({ start, first, steps, lang, name }: { start: string; /** What happened on the first date. */ first: Key; steps: Step[]; lang: Lang; name: string }) {
  const t = translator(lang);
  const word = (s: Step) => s.state === "paid" ? t("Paid") : s.state === "late" ? (s.remaining < s.paise ? t("Due, {amount} left", { amount: money(s.remaining) }) : t("Due now"))
    : s.state === "next" ? (s.remaining < s.paise ? t("{remaining} left", { remaining: money(s.remaining) }) : t("Coming")) : t("Not running");
  return <div className={css.scroll} tabIndex={steps.length > 4 ? 0 : undefined} role="group" aria-label={t("Payments of {name}", { name })}>
    <ol className={css.line}>
      <li className={steps[0]!.state === "off" ? css.off : css.paid}><i aria-hidden/><span>{day(start, lang)}</span><small>{t(first)}</small></li>
      {steps.map((s, k) => <li key={s.date} className={css[s.state]}>
        <i aria-hidden>{SIGN[s.state] || k + 1}</i><span>{day(s.date, lang)}</span><strong>{money(s.paise)}</strong>{s.state !== "off" && <small>{word(s)}</small>}
        {k === steps.length - 1 && <small>{t("Last payment")}</small>}
      </li>)}
    </ol>
  </div>;
}
