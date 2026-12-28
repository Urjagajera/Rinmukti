import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Delivery } from "@/components/Delivery";
import { LiveSearch } from "@/components/LiveSearch";
import { mayI } from "@/lib/me";
import { getLabels } from "@/lib/lang";
import type { Key } from "@/lib/i18n";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import type { listDeliveries } from "../../../../../../packages/db/src/deliveries";
import { DELIVERY_GROUPS, type DeliveryGroup } from "../../../../../../packages/core/src/delivery";

const GROUP: Record<DeliveryGroup, Key> = {
  scheduled: "Scheduled", simulated: "Simulated", sent: "On the way", delivered: "Reached", failed: "Failed", unknown: "Not sure", stopped: "Not needed",
};

export default async function RemindersPage({ searchParams }: { searchParams: Promise<{ q?: string; group?: string; done?: string; error?: string }> }) {
  const sp = await searchParams;
  const { t, say } = await getLabels();
  const group = DELIVERY_GROUPS.find((g) => g === sp.group);
  const q = typeof sp.q === "string" ? sp.q.slice(0, 100) : "";
  const link = (g?: DeliveryGroup, extra: Record<string, string> = {}) => {
    const s = new URLSearchParams({ ...(q ? { q } : {}), ...(g ? { group: g } : {}), ...extra }).toString();
    return `/activity/reminders${s ? `?${s}` : ""}`;
  };
  const [d, may] = await Promise.all([
    ownerGet<Awaited<ReturnType<typeof listDeliveries>>>(`/api/owner/deliveries?${new URLSearchParams({ q, group: group ?? "" })}`), mayI("collect"),
  ]);
  const [here, failed] = [link(group, { done: "1" }), link(group)];
  async function retry(fd: FormData) {
    "use server";
    const r = await ownerPost(`/api/owner/deliveries/${encodeURIComponent(String(fd.get("id")))}/retry`, {});
    revalidatePath("/activity", "layout");
    redirect(r.ok ? here : `${failed}${failed.includes("?") ? "&" : "?"}error=${encodeURIComponent(r.message ?? "It could not be planned again.")}`);
  }
  const e = d.emails30Days;
  return <>
    <p className="crumb"><Link href="/activity">{t("Payments and reminders")}</Link> / {t("Reminder history")}</p>
    <div className="topbar"><div><h1>{t("Reminder history")}</h1>
      <p className="sub">{t("Did the buyer get it, and what should you do next? Last 90 days, and the next 14 days of planned reminders.")}</p></div></div>
    {sp.error && <div role="alert" className="banner critical">{say(sp.error)}</div>}
    {sp.done && <div role="status" className="banner good">{t("Planned again. It goes out with the next run, within your rules.")}</div>}
    <LiveSearch q={q} className="delivery-search" action="/activity/reminders" role="search">
      <label>{t("Buyer name or code")}<input type="search" name="q" defaultValue={q} maxLength={100} /></label>
      {group && <input type="hidden" name="group" value={group} />}
      <button type="submit">{t("Find")}</button>
      {q && <Link className="button ghost" href={`/activity/reminders${group ? `?group=${group}` : ""}`}>{t("Clear")}</Link>}
    </LiveSearch>
    <nav className="delivery-filters" aria-label={t("Filter by outcome")}>
      <Link href={link()} aria-current={group ? undefined : "page"}>{t("All past")}</Link>
      {DELIVERY_GROUPS.map((g) => <Link key={g} href={link(g)} aria-current={g === group ? "page" : undefined}>{t(GROUP[g])} <span>{d.counts[g]}</span></Link>)}
    </nav>
    <p className="hint">{e.sent
      ? t(e.unknown ? "Real emails in the last 30 days: {ok} of {n} confirmed as delivered, {x} not sure." : "Real emails in the last 30 days: {ok} of {n} confirmed as delivered.", { ok: e.delivered, n: e.sent, x: e.unknown })
      : t("No real emails in the last 30 days.")} {t("Simulated messages are never counted as delivered.")}</p>
    {d.items.length === 0
      ? <p>{t(q || group ? "Nothing matches. Try another buyer or outcome." : "No reminders or calls yet. They appear here once the first one is due.")}</p>
      : <ul className="deliveries">{d.items.map((x) => <Delivery key={x.kind + x.id} d={x} retry={may ? retry : undefined} />)}</ul>}
    {d.more > 0 && <p className="hint">{t("Showing {n}. {more} more: search for a buyer or pick an outcome.", { n: d.items.length, more: d.more })}</p>}
  </>;
}
