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
  const [n, { error }] = await Promise.all([ownerGet<Notices>("/api/owner/notices"), searchParams]);
  const calls = await mayI("collect");
  const unread = n.items.filter((i) => !i.read);
  const read = n.items.filter((i) => i.read);
  const list = (items: Notices["items"]) => <ul className="notices">
    {items.map((i) => <li key={i.key} className={i.read ? "read" : undefined}>
      <Icon name={AGENDA[i.kind].icon} size={17}/>
      <Link href={AGENDA[i.kind].href(i, calls)}>
        <strong>{agendaLabel(i, n.today)} · {i.buyerName}</strong>
        <span className="hint">{i.invoiceNumber} · {inr(i.amount)}</span>
      </Link>
      <span className={i.date < n.today && i.kind !== "dispute" ? "late-tag" : "come-tag"}>{i.date === n.today ? "Today" : day(i.date)}{i.time && `, ${i.time}`}</span>
      <form action={mark}>
        <input type="hidden" name="key" value={i.key}/><input type="hidden" name="read" value={String(!i.read)}/>
        <button className="ghost" type="submit" aria-label={`Mark ${i.invoiceNumber} ${agendaLabel(i, n.today).toLowerCase()} as ${i.read ? "unread" : "read"}`}>{i.read ? "Mark unread" : "Mark read"}</button>
      </form>
    </li>)}
  </ul>;
  return (
    <>
      <div className="topbar">
        <div><h1>Notifications</h1>
          <p className="sub">Overdue, open disputes and the next 7 days. Marking as read sends nothing to buyers.</p></div>
        <div className="quick">
          <Link className="button ghost" href="/calendar"><Icon name="calendar"/>Calendar</Link>
          {unread.length > 0 && <form action={mark}>
            {unread.slice(0, 1000).map((i) => <input key={i.key} type="hidden" name="key" value={i.key}/>)}
            <input type="hidden" name="read" value="true"/>
            <button type="submit">Mark all as read</button>
          </form>}
        </div>
      </div>
      {error && <div role="alert" className="banner critical">That was not saved. Try again.</div>}
      {unread.length ? list(unread) : <p>You are up to date.</p>}
      {read.length > 0 && <details><summary>Already read ({read.length})</summary>{list(read)}</details>}
    </>
  );
}
