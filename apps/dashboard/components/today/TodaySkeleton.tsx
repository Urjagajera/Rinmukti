import { STAGE } from "./CashParts";
import css from "./today.module.css";

/** The shape of Today while its figures load. The style in noscript shows the finished page to a browser without scripts. */
export function TodaySkeleton() {
  const bone = (width: string, height: number | string, marginBottom = 12) => <div className={css.bone} style={{ width, height, marginBottom, maxWidth: "100%" }}/>;
  return <div aria-hidden className="today-skeleton">
    <noscript><style>{`.today-skeleton{display:none}div[hidden][id^="S:"]{display:block!important}`}</style></noscript>
    {bone("240px", 44, 20)}{bone("640px", 60)}{bone("520px", 28, 20)}{bone("100%", STAGE, 16)}{bone("100%", 84)}
  </div>;
}
