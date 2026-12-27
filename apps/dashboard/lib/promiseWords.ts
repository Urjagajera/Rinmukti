import type { PromiseHistory } from "../../../packages/db/src/promiseHistory";
import type { Translate } from "./i18n";

/** Fewer settled dates than this say little about a buyer. The credit score asks for three paid bills too. */
const FEW = 3;

/** M77: what became of the missed dates, in one line. Counts only: a percentage of two dates would mislead. */
export function promiseNotes(p: PromiseHistory, t: Translate): string {
  const later = p.missed - p.unpaid;
  return [
    later > 0 && (p.typicalDelay === null ? t("Missed but paid later: {n}.", { n: later })
      : t(p.typicalDelay === 1 ? "Missed but paid later: {n}, typically 1 day late." : "Missed but paid later: {n}, typically {days} days late.", { n: later, days: p.typicalDelay })),
    p.unpaid > 0 && t("Missed and still unpaid: {n}.", { n: p.unpaid }),
    p.settled > 0 && p.settled < FEW && t("Too few dates to judge by."),
  ].filter(Boolean).join(" ");
}
