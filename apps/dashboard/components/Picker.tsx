"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useLabels } from "@/components/LabelsProvider";
import css from "./picker.module.css";

export interface PickItem {
  id: string;
  name: string;
  /** Smaller lines under the name, already in the reader's language. */
  lines: string[];
  /** Shown in bold at the end of the last line. */
  flag?: string;
  /** Which filters this item belongs to. */
  groups?: string[];
  href?: string;
}
type Filter = { value: string; label: string };
interface List { label: string; items: PickItem[]; filters?: Filter[] }

function useSearch({ items, filters }: List) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState(filters?.[0]?.value ?? "");
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const first = filters?.[0]?.value;
  const visible = items.filter((i) => {
    const text = [i.name, i.id, ...i.lines].join(" ").toLowerCase();
    return words.every((w) => text.includes(w)) && (!filters || filter === first || i.groups?.includes(filter));
  });
  return { query, setQuery, filter, setFilter, visible };
}

function Controls({ label, filters, s }: List & { s: ReturnType<typeof useSearch> }) {
  const { t } = useLabels();
  return <>
    <input type="search" aria-label={label} placeholder={label} maxLength={80} value={s.query} onChange={(e) => s.setQuery(e.target.value)}
      // Inside a form, Enter would send the form instead of searching.
      onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}/>
    {filters && <select aria-label={t("Show")} value={s.filter} onChange={(e) => s.setFilter(e.target.value)}>
      {filters.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
    </select>}
  </>;
}
const Item = ({ i }: { i: PickItem }) => <>
  <strong>{i.name}</strong>
  {i.lines.map((line, n) => <span key={n}>{line}{n === i.lines.length - 1 && i.flag && <b> · {i.flag}</b>}</span>)}
</>;

/** The list on the left with search and a filter, and what was picked on the right. Items are links, or buttons with onPick. */
export function Picker({ current, onPick, children, ...list }: List & { current?: string; onPick?: (id: string) => void; children: React.ReactNode }) {
  const { t } = useLabels();
  const s = useSearch(list);
  const box = useRef<HTMLDivElement>(null);
  // Shows the picked item in a long list, without moving the page.
  useEffect(() => {
    const item = box.current!.querySelector<HTMLElement>("[aria-current=true],[aria-pressed=true]");
    if (item && (item.offsetTop < box.current!.scrollTop || item.offsetTop + item.offsetHeight > box.current!.scrollTop + box.current!.clientHeight)) box.current!.scrollTop = item.offsetTop - 60;
  }, [current]);
  return <div className={css.grid}>
    <aside className={css.side}>
      <Controls {...list} s={s}/>
      <div className={css.list} ref={box}>
        {s.visible.map((i) => i.href
          ? <Link key={i.id} href={i.href} scroll={false} aria-current={i.id === current ? "true" : undefined}><Item i={i}/></Link>
          : <button key={i.id} type="button" aria-pressed={i.id === current} onClick={() => onPick?.(i.id)}><Item i={i}/></button>)}
        {s.visible.length === 0 && <p className="hint">{t("Nothing matches. Try fewer letters.")}</p>}
      </div>
    </aside>
    <div className={css.main}>{children}</div>
  </div>;
}

/** The same list as one field of a form. */
export function PickOne({ name, value, onChange, legend, ...list }: List & { name: string; legend: string; value?: string; onChange?: (id: string) => void }) {
  const { t } = useLabels();
  const s = useSearch(list);
  const [own, setOwn] = useState(value ?? "");
  const picked = onChange ? value : own;
  const visible = new Set(s.visible);
  return <fieldset className={css.field}>
    <legend>{legend}</legend>
    <Controls {...list} s={s}/>
    <div className={css.list}>
      {/* A hidden choice stays in the form. Only a visible one is required, or the browser has nowhere to show its message. */}
      {list.items.map((i) => <label key={i.id} hidden={!visible.has(i)}>
        <input type="radio" name={name} value={i.id} checked={picked === i.id} required={visible.has(i)} onChange={() => (onChange ?? setOwn)(i.id)}/>
        <Item i={i}/>
      </label>)}
      {s.visible.length === 0 && <p className="hint">{t("Nothing matches. Try fewer letters.")}</p>}
    </div>
  </fieldset>;
}
