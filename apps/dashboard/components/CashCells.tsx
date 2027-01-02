import { day } from "@/components/owner";
import { translator, type Lang } from "@/lib/i18n";
import type { CashOutcome } from "../../../packages/core/src/cashScenario";

/** Paise, without ".00" on whole rupees. */
export const money = (n: number) => (n < 0 ? "−" : "") + "₹" + (Math.abs(n) / 100).toLocaleString("en-IN", { minimumFractionDigits: n % 100 ? 2 : 0 });

/** Keep the first breach separate from the date of the lowest balance. */
export function CashCells({ r, lang }: { r: CashOutcome; lang: Lang }) {
  const t = translator(lang);
  return <><td className="num">{r.shortOn ? day(r.shortOn, lang) : t("None")}</td>
    <td className="num">{money(r.lowest)}<br /><span className="hint">{day(r.lowestOn, lang)}</span></td>
    <td className="num"><span className={`status ${r.gap ? "critical" : "good"}`}><span className="dot" aria-hidden />{r.gap ? money(r.gap) : t("Nothing")}</span></td></>;
}
