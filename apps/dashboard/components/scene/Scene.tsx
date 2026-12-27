"use client";
import { useEffect, useRef, useState } from "react";
import { inr } from "@/lib/format";
import { flow } from "./water";
import css from "./scene.module.css";

/** Where the truck waits, just before the arch at 6, and where it is once it has crossed. In % of the width. */
export const WAITS = 44.5, CROSSED = 78;

/**
 * The bridge with a gap. `gone`: which of its 10 arches are missing. `filled`: how many of those are back, in order.
 * Decoration only: the words beside it always say the same thing.
 */
export function Scene({ gone, filled = 0, at = WAITS, numbers, priority, arrive, className = "", children }: {
  gone: number[]; filled?: number; at?: number; /** Rupee amounts printed in the water. */ numbers: number[]; /** On the first screen: load now. */ priority?: boolean;
  /** Build the bridge and drive up to the gap when the page opens. */ arrive?: boolean; className?: string; children?: React.ReactNode;
}) {
  const water = useRef<HTMLCanvasElement>(null);
  const amounts = numbers.join();
  const [start] = useState(at); // so that it only rocks when it really drives
  useEffect(() => (amounts ? flow(water.current!, amounts.split(",").map((n) => inr(+n))) : undefined), [amounts]);
  const load = priority ? { loading: "eager", fetchPriority: "high" } as const : { loading: "lazy" } as const;
  return <div className={`${css.scene} ${className}`} aria-hidden>
    <div className={`${css.in} ${at === CROSSED ? css.crossed : ""} ${at !== start ? css.moved : ""} ${arrive ? css.arrive : ""}`}>
      {/* eslint-disable @next/next/no-img-element -- already sized and compressed; the layers must share one box */}
      <img className={css.full} src="/art/back.webp" alt="" {...load}/>
      <canvas ref={water} className={css.water} style={{ fontFamily: "var(--font-mono), monospace" }}/>
      <div className={css.bridge}>{Array.from({ length: 10 }, (_, i) => {
        const g = gone.indexOf(i);
        return <i key={i} className={g < 0 ? undefined : g < filled ? css.back : css.gone} style={arrive ? { animationDelay: `${(g < 0 ? 80 : 900) + i * 60}ms` } : undefined}/>;
      })}</div>
      <img className={css.truck} src="/art/truck.webp" alt="" style={{ left: `${at}%` }} {...load}/>
      <img className={css.front} src="/art/front.webp" alt="" {...load}/>
      {children}
    </div>
  </div>;
}
