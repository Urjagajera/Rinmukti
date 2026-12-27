import { useEffect, useLayoutEffect, useRef } from "react";
import { inr } from "@/lib/format";

const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** An amount that counts to its new value, so the eye sees that it changed and which way. */
export function Rolling({ value }: { value: number }) {
  const el = useRef<HTMLElement>(null), shown = useRef(value);
  useBrowserLayoutEffect(() => {
    const from = shown.current, start = performance.now();
    if (from === value) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { shown.current = value; return; }
    let frame = 0;
    const step = (now: number) => {
      const k = Math.min(1, Math.max(0, (now - start) / 600));
      shown.current = k < 1 ? Math.round(from + (value - from) * (1 - (1 - k) ** 3)) : value;
      el.current!.textContent = inr(shown.current);
      if (k < 1) frame = requestAnimationFrame(step);
    };
    step(start);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <b ref={el}>{inr(value)}</b>;
}
