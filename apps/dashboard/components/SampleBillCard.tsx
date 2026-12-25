import { inr } from "@/lib/format";
import type { PublicTranslate } from "@/lib/i18nPublic";
import { SAMPLE_SELLER, type SampleBill } from "@/lib/sample";

/** The sample bill as a piece of paper, with the reasons for its estimate. */
export function SampleBillCard({ bill, due, t }: { bill: SampleBill; due: string; t: PublicTranslate }) {
  return <figure className="paper-bill">
    <div className="paper-top"><strong>{SAMPLE_SELLER}</strong><span className="pill">{t("Sample")}</span></div>
    <dl>
      <div><dt>{t("Bill")}</dt><dd>{bill.number}</dd></div>
      <div><dt>{t("To")}</dt><dd>{bill.buyer}</dd></div>
      <div className="amount"><dt>{t("Due {date}", { date: due })}</dt><dd>{inr(bill.amount)}</dd></div>
    </dl>
    <figcaption>
      <strong className="late-tag">{t("{n} days overdue", { n: -bill.daysToDue })}</strong>
      <p>{t("Why it is marked likely late")}</p>
      <ul>{bill.reasons.slice(0, 3).map((r) => <li key={r.key}>{t(r.key, r.vars)}</li>)}</ul>
    </figcaption>
  </figure>;
}
