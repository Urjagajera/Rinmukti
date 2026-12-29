import { getLabels } from "@/lib/lang";
import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { AGENDA, agendaLabel } from "@/components/agenda";
import { Icon } from "@/components/Icon";
import { day } from "@/components/owner";
import { inr } from "@/lib/format";
import { mayI } from "@/lib/me";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import type { Notices } from "../../../../../packages/db/src/agenda";

async function mark(fd: FormData) {
  "use server";
  const r = await ownerPost("/api/owner/notices/read", { keys: fd.getAll("key").map(String), read: fd.get("read") === "true" });
  revalidatePath("/", "layout");
  if (!r.ok) redirect("/notifications?error=1");
}

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { lang, t, say } = await getLabels();
  const [n, { error }] = await Promise.all([ownerGet<Notices>("/api/owner/notices"), searchParams]);
  const calls = await mayI("collect");
  const unread = n.items.filter((i) => !i.read);
  const read = n.items.filter((i) => i.read);
  const list = (items: Notices["items"]) => <ul className="notices">
    {items.map((i) => <li key={i.key} className={i.read ? "read" : undefined}>
      <Icon name={AGENDA[i.kind].icon} size={17}/>
      <Link href={AGENDA[i.kind].href(i, calls)}>
        <strong>{say(agendaLabel(i, n.today))} · {i.buyerName}</strong>
        <span className="hint">{i.kind === "review" ? t("Look at this before you sell more on credit.") : `${i.invoiceNumber} · ${inr(i.amount)}`}</span>
      </Link>
      <span className={i.date < n.today && !["dispute", "proof", "review"].includes(i.kind) ? "late-tag" : "come-tag"}>{i.date === n.today ? t("Today") : day(i.date, lang)}{i.time && `, ${i.time}`}</span>
      <form action={mark}>
        <input type="hidden" name="key" value={i.key}/><input type="hidden" name="read" value={String(!i.read)}/>
        <button className="ghost" type="submit" aria-label={t(i.read ? "Mark {invoiceNumber} {label} as unread" : "Mark {invoiceNumber} {label} as read", { invoiceNumber: i.invoiceNumber || i.buyerName, label: say(agendaLabel(i, n.today)) })}>{i.read ? t("Mark unread") : t("Mark read")}</button>
      </form>
    </li>)}
  </ul>;
  return (
    <>
      <div className="topbar">
        <div><h1>{t("Notifications")}</h1>
          <p className="sub">{t("Overdue, open disputes and the next 7 days. Marking as read sends nothing to buyers.")}</p></div>
        <div className="quick">
          <Link className="button ghost" href="/calendar"><Icon name="calendar"/>{t("Calendar")}</Link>
          {unread.length > 0 && <form action={mark}>
            {unread.slice(0, 1000).map((i) => <input key={i.key} type="hidden" name="key" value={i.key}/>)}
            <input type="hidden" name="read" value="true"/>
            <button type="submit">{t("Mark all as read")}</button>
          </form>}
        </div>
      </div>
      {error && <div role="alert" className="banner critical">{t("That was not saved. Try again.")}</div>}
      {unread.length ? list(unread) : <p>{t("You are up to date.")}</p>}
      {read.length > 0 && <details><summary>{t("Already read ({n})", { n: read.length })}</summary>{list(read)}</details>}
    </>
  );
}
