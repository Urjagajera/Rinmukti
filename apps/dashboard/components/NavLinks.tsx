"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Icon, type SymbolName } from "./Icon";
import { Logo } from "./Logo";
import { ThemeToggle } from "./ThemeToggle";
import { MoreMenu } from "./MoreMenu";
import { inr } from "@/lib/format";
import type { OwnerSearch } from "@/lib/ownerTypes";

const groups: [string, [string, string, SymbolName][]][] = [
  ["Workspace", [
    ["/", "Overview", "home"], ["/briefing", "Daily briefing", "file"], ["/ask", "Ask Rinmukti", "spark"],
  ]],
  ["Collections", [
    ["/receivables", "Bills", "bill"], ["/buyers", "Buyers", "people"], ["/tasks", "Calls", "phone"],
    ["/activity", "Payments & reminders", "wallet"], ["/installments", "Installments", "calendar"],
    ["/disputes", "Disputes & delivery", "flag"], ["/recovery", "Recovery assistant", "shield"],
  ]],
  ["Insights", [
    ["/cash", "Cash forecast", "chart"], ["/cash-cycle", "Cash cycle", "cycle"], ["/credit", "Buyer credit", "shield"],
  ]],
  ["Tools", [
    ["/voice", "Voice agent", "voice"], ["/whatsapp", "WhatsApp agent", "chat"], ["/upload", "Upload bills", "upload"],
  ]],
];
const settings: [string,string,SymbolName] = ["/settings", "Settings", "settings"];
const pages = [...groups.flatMap(([, entries]) => entries), settings];

export function Navigation({ company, owner, code, theme, calls, disputes, children }: {
  company: string; owner: string; code: string; theme: "light" | "dark";
  calls: number; disputes: number; children: React.ReactNode;
}) {
  const path = usePathname();
  const drawer = useRef<HTMLDialogElement>(null);
  const finder = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const matches = pages.filter(([, label]) => label.toLowerCase().includes(query.trim().toLowerCase()));
  const [found, setFound] = useState<{ q: string; result: OwnerSearch | "failed" } | null>(null);
  const q = query.trim();
  // Results are kept with the text they answer, so a slow reply never shows under newer text.
  const records = found?.q === q ? found.result : null;
  useEffect(() => {
    if (q.length < 2) return;
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/search?q=${encodeURIComponent(q)}`, { signal: abort.signal });
        if (res.redirected) return window.location.assign("/login?expired=1");
        setFound({ q, result: res.ok ? await res.json() as OwnerSearch : "failed" });
      } catch {
        if (!abort.signal.aborted) setFound({ q, result: "failed" });
      }
    }, 200);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [q]);
  const counts: Record<string, number> = { "/tasks": calls, "/disputes": disputes };
  function close() {
    drawer.current?.close();
    finder.current?.close();
    setQuery("");
  }
  useEffect(close, [path]);
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        drawer.current?.close();
        finder.current?.showModal();
      }
    }
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, []);
  function item([href, label, icon]: typeof settings) {
    return <Link key={href} href={href} onClick={close} aria-current={path === href ? "page" : href !== "/" && path.startsWith(href + "/") ? "true" : undefined}>
      <Icon name={icon}/>{label}{!!counts[href] && <span className="count">{counts[href]}</span>}
    </Link>;
  }
  const links = <nav className="rail" aria-label="Main">
    <div className="rail-brand"><Link href="/" onClick={close}><Logo/></Link>
      <button className="icon-btn small-only" onClick={close} aria-label="Close navigation"><Icon name="close"/></button>
    </div>
    <div className="rail-list">{groups.map(([group, entries]) => <div key={group}>
      <h2>{group}</h2>{entries.map(item)}
    </div>)}</div>
    <div className="rail-end">{item(settings)}</div>
  </nav>;
  return <>
    <a className="skip" href="#content">Skip to content</a>
    <aside className="desktop-rail">{links}</aside>
    <dialog className="drawer" aria-label="Navigation" ref={drawer} onClick={e => { if (e.target === e.currentTarget) close(); }}>{links}</dialog>
    <header className="workspace-bar">
      <button className="icon-btn small-only" aria-label="Open navigation" onClick={() => drawer.current?.showModal()}><Icon name="menu" size={21}/></button>
      <Link className="small-only" href="/"><Logo/></Link>
      <span className="company"><Icon name="office" size={19}/>{company}</span>
      <button className="find" aria-label="Search buyers, bills and pages" onClick={() => finder.current?.showModal()}>
        <Icon name="search"/><span>Search</span><kbd>⌘ K</kbd>
      </button>
      <ThemeToggle initial={theme}/>
      <MoreMenu label={<><span className="avatar">{owner.split(/\s+/).slice(0,2).map(word=>word[0]).join("").toUpperCase()}</span>
        <span className="owner-name">{owner}</span><Icon name="down" size={15}/></>}>
        <strong>{company}</strong><small>{owner} · {code}</small>{children}
      </MoreMenu>
    </header>
    <dialog className="finder" ref={finder} aria-label="Search" onClose={() => setQuery("")} onClick={e => { if (e.target === e.currentTarget) close(); }}>
      <div><div className="finder-input"><Icon name="search"/>
        <input autoFocus aria-label="Search buyers, bills and pages" placeholder="Buyer, bill number or page" value={query} onChange={e=>setQuery(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter") finder.current?.querySelector("a")?.click(); }}/>
        <button className="icon-btn" aria-label="Close search" onClick={close}><Icon name="close"/></button>
      </div><nav aria-label="Search results">
        {matches.map(item)}
        {records && records !== "failed" && <>
          {records.buyers.length > 0 && <h3>Buyers</h3>}
          {records.buyers.map(b => <Link key={b.buyerCode} href={`/buyers/${encodeURIComponent(b.buyerCode)}`} onClick={close}>
            <Icon name="people"/><span>{b.name}</span><small>{b.buyerCode} · {inr(b.outstanding)} owed</small>
          </Link>)}
          {records.bills.length > 0 && <h3>Bills</h3>}
          {records.bills.map(b => <Link key={b.invoiceNumber} onClick={close}
            href={b.status === "paid" || b.status === "written_off" ? `/buyers/${encodeURIComponent(b.buyerCode)}` : `/receivables?q=${encodeURIComponent(b.invoiceNumber)}`}>
            <Icon name="bill"/><span>{b.invoiceNumber}</span><small>{b.buyerName} · {b.status === "paid" ? "Paid" : b.status === "written_off" ? "Written off" : inr(b.outstanding)}</small>
          </Link>)}
        </>}
        <p role="status">{q.length < 2 ? "" : records === "failed" ? "Buyers and bills could not be searched. Try again."
          : !records ? "Searching…" : !matches.length && !records.buyers.length && !records.bills.length ? "Nothing found" : ""}</p>
      </nav></div>
    </dialog>
  </>;
}
