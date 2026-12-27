import type { CashForecast } from "../../../../packages/core/src/cashForecast";
import { cashWords, threadWords, type CashStory } from "@/lib/cashWords";
import { inr } from "@/lib/format";
import type { Lang } from "@/lib/i18n";
import css from "./today.module.css";

/** Parts that Today and the public sample share. */
export const STAGE = "clamp(440px, calc(100vh - 380px), 640px)";

export function CashHead({ title, text, more, children }: CashStory & { children?: React.ReactNode }) {
  return <div className={css.head} aria-live="polite"><h1 key={title}>{title}</h1><p>{text}{more && ` ${more}`}</p>{children}</div>;
}

/** The numbers behind the picture. Every buyer and payment is listed here, also those the picture groups. */
export function CashTable({ f, lang, href }: { f: CashForecast; lang: Lang; href?: (buyerCode: string) => string }) {
  const s = f.shortfall!, t = cashWords(lang), w = threadWords(f.today, lang);
  const buyer = (code: string, name: string) => (href ? <a href={href(code)}>{name}</a> : name);
  const group = (title: string, rows: Array<{ name: React.ReactNode; when: string; amount: number }>) => rows.length > 0 && <tbody>
    <tr><th scope="colgroup">{title}</th><th>{t("When")}</th><th className="num">{t("Amount")}</th></tr>
    {rows.map((r, i) => <tr key={i}><td>{r.name}</td><td>{r.when}</td><td className="num">{inr(r.amount)}</td></tr>)}
  </tbody>;
  return <details className={css.table}><summary>{t("Show as table")}</summary><div className="scroll-x"><table>
    {group(t("Money you’ll have"), [{ name: w.bank, when: t("today"), amount: f.startBalance }, ...s.coming.map((c) => ({ name: buyer(c.buyerCode, c.buyerName), when: w.by(c.on), amount: c.amount }))])}
    {group(t("What you must pay"), [...s.going.map((g) => ({ name: g.name, when: w.on(g.on), amount: g.amount })), ...(f.keepAtLeast > 0 ? [{ name: w.keep, when: "", amount: f.keepAtLeast }] : [])])}
    <tbody className={css.missing}><tr><th scope="row">{t("still missing")}</th><td>{w.on(s.by)}</td><td className="num">{inr(s.missing)}</td></tr></tbody>
    {group(t("Who could pay"), s.canHelp.map((c) => ({ name: buyer(c.buyerCode, c.buyerName), when: w.late(c.oldestDue), amount: c.amount })))}
  </table></div></details>;
}
