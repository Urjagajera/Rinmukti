"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Icon, type SymbolName } from "./Icon";
import { Logo } from "./Logo";
import { ThemeToggle } from "./ThemeToggle";
import { MoreMenu } from "./MoreMenu";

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
    return <Link key={href} href={href} onClick={close} aria-current={path === href ? "page" : undefined}>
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
      <button className="find" aria-label="Find a page" onClick={() => finder.current?.showModal()}>
        <Icon name="search"/><span>Find a page</span><kbd>⌘ K</kbd>
      </button>
      <ThemeToggle initial={theme}/>
      <MoreMenu label={<><span className="avatar">{owner.split(/\s+/).slice(0,2).map(word=>word[0]).join("").toUpperCase()}</span>
        <span className="owner-name">{owner}</span><Icon name="down" size={15}/></>}>
        <strong>{company}</strong><small>{owner} · {code}</small>{children}
      </MoreMenu>
    </header>
    <dialog className="finder" ref={finder} aria-label="Find a page" onClose={() => setQuery("")} onClick={e => { if (e.target === e.currentTarget) close(); }}>
      <div><div className="finder-input"><Icon name="search"/>
        <input autoFocus aria-label="Search pages" placeholder="Find a page" value={query} onChange={e=>setQuery(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter") finder.current?.querySelector("a")?.click(); }}/>
        <button className="icon-btn" aria-label="Close search" onClick={close}><Icon name="close"/></button>
      </div><nav aria-label="Matching pages">{matches.length ? matches.map(item) : <p>No matching pages</p>}</nav></div>
    </dialog>
  </>;
}
