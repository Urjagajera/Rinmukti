"use client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { inr } from "@/lib/format";
import { layoutThreads, type Look, type Row, type ThreadsInput } from "@/lib/threads";
import { startDrawing, type Drag } from "./draw";
import { Rolling } from "./Rolling";
import css from "./threads.module.css";

export interface ThreadLabels { sources: string; bills: string; helpers: string; missing: string; left: string }
/** Two large captions that only the landing story uses. */
export interface Caption { amount: number; note: string }

const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * Money you will have, what you must pay, the gap between them, and who could close it. Every name and amount is real
 * text and every buyer a real button; the canvas behind them is decoration.
 */
export function CashThreads({ input, look, labels, onPick, have, total, phone, height, className = "" }: {
  input: ThreadsInput; look: Look; labels: ThreadLabels;
  /** Tapped, or dropped on the gap. */
  onPick?: (id: string) => void;
  have?: Caption; total?: Caption; phone?: React.ReactNode;
  /** CSS height; the picture grows past it when its labels need more. */
  height: string; className?: string;
}) {
  const stage = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef<ReturnType<typeof startDrawing> | null>(null);
  const drag = useRef<{ id: string; x: number; y: number; moved: boolean } | null>(null);
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  const { moment, who, joined } = look;
  const at = useMemo(() => (box ? layoutThreads(input, { moment, who, joined }, box.w, box.h) : null), [input, moment, who, joined, box]);

  useBrowserLayoutEffect(() => {
    const el = stage.current!;
    // The wished height is read from an empty element: the stage's own height already includes any growth.
    const wish = el.firstElementChild as HTMLElement;
    const measure = () => setBox((b) => (b && b.w === el.clientWidth && b.h === wish.offsetHeight ? b : { w: el.clientWidth, h: wish.offsetHeight }));
    const size = new ResizeObserver(measure); size.observe(el); size.observe(wish); measure();
    drawing.current = startDrawing(canvas.current!);
    return () => { size.disconnect(); drawing.current?.stop(); };
  }, []);
  useEffect(() => { if (at) drawing.current?.show(at); }, [at]);

  const place = (id: string): { className: string; style?: React.CSSProperties } => {
    const b = at?.labels[id];
    if (!at) return { className: "" };
    return b ? { className: "", style: { width: b.scale ? b.w / b.scale : b.w, height: b.scale ? b.h / b.scale : b.h, transform: `translate(${b.x}px,${b.y}px)${b.scale ? ` scale(${b.scale})` : ""}` } } : { className: css.off! };
  };
  const label = (id: string, kind: string, children: React.ReactNode) => {
    const p = place(id);
    return <p key={id} className={`${css.l} ${kind} ${p.className}`} style={p.style}>{children}</p>;
  };
  const amount = (r: Row) => <span>{inr(r.amount)}{r.note && <i>, {r.note}</i>}</span>;
  const local = (e: React.PointerEvent) => { const r = stage.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

  const helper = (r: Row) => {
    const p = place(r.id);
    return <button key={r.id} type="button" className={`${css.l} ${css.row} ${css.help} ${p.className}`} style={p.style} aria-pressed={look.who === r.id}
      onPointerEnter={(e) => {
        const from = at?.labels[r.id], hole = at?.holes[0];
        if (e.pointerType === "mouse" && from && hole) drawing.current?.pull({ id: r.id, x: from.x + from.w + (hole.x - from.x - from.w) * 0.8, y: hole.y, soft: true });
      }}
      onPointerLeave={() => { if (!drag.current?.moved) drawing.current?.pull(null); }}
      onPointerDown={(e) => { drag.current = { id: r.id, x: e.clientX, y: e.clientY, moved: false }; }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || d.id !== r.id || (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 8)) return;
        if (!d.moved) { d.moved = true; e.currentTarget.setPointerCapture(e.pointerId); }
        drawing.current?.pull({ id: r.id, ...local(e) } satisfies Drag);
      }}
      onPointerUp={(e) => {
        drawing.current?.pull(null);
        if (drag.current?.moved && at && local(e).x > at.block.x - 140 && look.who !== r.id) onPick?.(r.id);
        // The click that follows a drag must not count as a tap.
        if (!drag.current?.moved) drag.current = null; else setTimeout(() => { drag.current = null; });
      }}
      onPointerCancel={() => { drag.current = null; drawing.current?.pull(null); }}
      onClick={() => { if (!drag.current?.moved) onPick?.(r.id); }}>
      <b>{r.name}</b>{amount(r)}
    </button>;
  };

  return <div ref={stage} className={`${css.stage} ${at ? css.ready : ""} ${className}`} style={{ "--h": height, ...(at && { height: at.h }) } as React.CSSProperties}>
    <div aria-hidden style={{ position: "absolute", height, width: 1, visibility: "hidden" }}/>
    <canvas ref={canvas} aria-hidden/>
    {input.sources.length > 0 && label("head:sources", css.head!, labels.sources)}
    {have && label("have", css.big!, <><b>{inr(have.amount)}</b><span>{have.note}</span></>)}
    {input.sources.map((r) => label(r.id, css.row!, <><b>{r.name}</b>{amount(r)}</>))}
    {total && label("sum", css.big!, <><b>{inr(total.amount)}</b><span>{total.note}</span></>)}
    {label("head:bills", css.head!, labels.bills)}
    {input.bills.map((r, i) => label(r.id, i === input.bills.length - 1 ? `${css.big} ${css.last}` : css.row!, <><b>{r.name}</b>{amount(r)}</>))}
    {label("missing", `${css.big} ${css.gap}`, <><Rolling value={at ? at.missing : input.missing}/><span>{labels.missing}</span></>)}
    {at && at.left > 0 && label("left", `${css.row} ${css.left}`, <><b>{inr(at.left)}</b><span>{labels.left}</span></>)}
    {input.helpers.length > 0 && label("head:helpers", css.head!, labels.helpers)}
    {input.helpers.map(helper)}
    {phone && <div className={`${css.l} ${css.phone} ${place("phone").className}`} style={place("phone").style}>{phone}</div>}
  </div>;
}
