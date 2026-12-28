import { LiveSearch } from "@/components/LiveSearch";
import Link from "next/link";
import { HISTORY_GROUPS, type HistoryActor, type HistoryGroup } from "../../../../../packages/core/src/history";
import { ist } from "@/lib/format";
import { LOCALE, type Key, type Lang } from "@/lib/i18n";
import { getLabels } from "@/lib/lang";
import { ownerGet } from "@/lib/ownerApi";

const GROUP: Record<HistoryGroup, Key> = {
  bills: "Bills", payments: "Payments and promises", reminders: "Reminders and calls", agreements: "Installments and disputes", buyers: "Buyers", cash: "Cash", account: "Team, rules and account",
};
const WHO: Record<HistoryActor["kind"], Key> = { owner: "Owner", member: "Team", buyer: "Buyer", gateway: "Payment or phone company", system: "Rinmukti, automatic", unknown: "Not known" };
interface Item {
  seq: number; at: string; who: HistoryActor; group: HistoryGroup; text: Record<Lang, { text: string; detail: string | null }>;
  buyerCode: string | null; buyerName: string | null; invoiceNumber: string | null;
}
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

export default async function HistoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const { lang, t } = await getLabels();
  const one = (k: string) => (typeof sp[k] === "string" ? sp[k].trim() : "");
  const date = (k: string) => (isDate(one(k)) ? one(k) : "");
  const filters = { q: one("q").slice(0, 80), group: HISTORY_GROUPS.find((g) => g === one("group")) ?? "", from: date("from"), to: date("to") };
  const chosen = new URLSearchParams(Object.entries(filters).filter(([, v]) => v));
  const before = /^[1-9]\d{0,14}$/.test(one("before")) ? one("before") : "";
  const page = new URLSearchParams(chosen);
  if (before) page.set("before", before);
  const { items, more } = await ownerGet<{ items: Item[]; more: boolean }>(`/api/owner/history?${page}`);
  const older = new URLSearchParams(chosen);
  if (more) older.set("before", String(items.at(-1)!.seq));
  return <>
    <div className="topbar">
      <div><h1>{t("Change history")}</h1><p className="sub">{t("Who changed what, and when. Entries are added by the system and cannot be edited here.")}</p></div>
      {items.length > 0 && <a className="button ghost" href={`/history/download?${chosen}`} download>{t("Download CSV")}</a>}
    </div>
    <LiveSearch q={filters.q} className="filters" action="/history" role="search" aria-label={t("Filter the history")}>
      <label className="wide">{t("Buyer, bill or person")}
        <input type="search" name="q" defaultValue={filters.q} maxLength={80} placeholder={t("Name, code or bill number")}/>
      </label>
      <label>{t("Kind of change")}
        <select name="group" key={filters.group} defaultValue={filters.group}>
          <option value="">{t("All")}</option>{HISTORY_GROUPS.map((g) => <option key={g} value={g}>{t(GROUP[g])}</option>)}
        </select>
      </label>
      <label>{t("From")}<input type="date" name="from" key={`f${filters.from}`} defaultValue={filters.from}/></label>
      <label>{t("To")}<input type="date" name="to" key={`t${filters.to}`} defaultValue={filters.to}/></label>
      <button type="submit">{t("Apply")}</button>
      {chosen.size > 0 && <Link className="button ghost" href="/history">{t("Clear")}</Link>}
    </LiveSearch>
    {items.length === 0 ? <div className="card"><p>{t(chosen.size || before ? "No entry matches. Change the filters." : "Nothing has changed yet. Import your bills and each step shows up here.")}</p></div>
      : <div className="card scroll-x records"><table>
        <thead><tr><th>{t("When")}</th><th>{t("What happened")}</th><th>{t("Buyer and bill")}</th><th>{t("Who")}</th></tr></thead>
        <tbody>{items.map((i) => <tr key={i.seq}>
          <td data-label={t("When")} style={{ whiteSpace: "nowrap" }}>{ist(i.at, true, LOCALE[lang])}</td>
          <td data-label={t("What happened")}>{i.text[lang].text}{i.text[lang].detail && <div className="hint" style={{ overflowWrap: "anywhere" }}>{i.text[lang].detail}</div>}</td>
          <td data-label={t("Buyer and bill")}>{i.buyerCode ? <Link href={`/buyers/${encodeURIComponent(i.buyerCode)}`}>{i.buyerName}</Link> : "–"}{i.invoiceNumber && <div className="hint">{i.invoiceNumber}</div>}</td>
          <td data-label={t("Who")}>{i.who.name && <div style={{ overflowWrap: "anywhere" }}>{i.who.name}</div>}<span className={i.who.name ? "hint" : undefined}>{t(WHO[i.who.kind])}{i.who.id !== null && ` ${i.who.id}`}</span></td>
        </tr>)}</tbody>
      </table></div>}
    {(more || before) && <p style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
      {before && <Link className="button ghost" href={`/history?${chosen}`}>{t("Back to the newest")}</Link>}
      {more && <Link className="button ghost" href={`/history?${older}`}>{t("Show older")}</Link>}
    </p>}
  </>;
}
