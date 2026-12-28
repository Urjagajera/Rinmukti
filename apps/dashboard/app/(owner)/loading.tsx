import css from "@/components/today/today.module.css";
import { getLabels } from "@/lib/lang";

/** Shown at once after a click, while the page reads its records. The style in noscript shows the finished page without scripts. */
export default async function Loading() {
  const { t } = await getLabels();
  const bone = (width: string, height: number, marginBottom = 12) => <div aria-hidden className={css.bone} style={{ width, height, marginBottom, maxWidth: "100%" }}/>;
  return <div className="page-skeleton" role="status" aria-label={t("Loading…")}>
    <noscript><style>{`.page-skeleton{display:none}div[hidden][id^="S:"]{display:block!important}`}</style></noscript>
    {bone("260px", 40)}{bone("480px", 20, 28)}{bone("100%", 56, 16)}{bone("100%", 320)}
  </div>;
}
