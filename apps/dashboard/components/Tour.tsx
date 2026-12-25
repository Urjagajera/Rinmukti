"use client";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { translator, type Lang } from "@/lib/i18n";
import { tourSteps, type TourStep } from "@/lib/tour";
import type { Role } from "../../../packages/core/src/roles";

const target = (step: TourStep) => step.at.map((s) => document.querySelector(s)).find((el) => el?.getClientRects().length);

/** A native dialog, so Tab stays inside and Escape skips. Skipping and finishing are remembered the same way. */
export function Tour({ role, hasBills, lang, replay, finish }: { role: Role; hasBills: boolean; lang: Lang; replay: boolean; finish: () => Promise<void> }) {
  const t = translator(lang);
  const router = useRouter();
  const steps = tourSteps(role, hasBills);
  const box = useRef<HTMLDialogElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState(0);
  const [spot, setSpot] = useState<{ top: number; left: number; width: number; height: number } | null>(null);
  const step = steps[at]!;
  const last = at === steps.length - 1;

  useEffect(() => {
    document.querySelector("details.more")?.removeAttribute("open");
    if (!box.current?.open) box.current?.showModal();
  }, []);
  useLayoutEffect(() => {
    const el = target(step);
    const measure = () => {
      if (!el) return setSpot(null);
      const r = el.getBoundingClientRect();
      const [top, left] = [Math.max(r.top - 6, 4), Math.max(r.left - 6, 4)];
      setSpot({ top, left, width: Math.min(r.right + 6, window.innerWidth - 4) - left, height: Math.min(r.bottom + 6, window.innerHeight - 4) - top });
    };
    el?.scrollIntoView({ block: "start" });
    measure();
    next.current?.focus();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => { window.removeEventListener("resize", measure); window.removeEventListener("scroll", measure, true); };
  }, [step.title]); // eslint-disable-line react-hooks/exhaustive-deps

  async function closed() {
    window.scrollTo(0, 0);
    await finish().catch(() => {}); // offline: it is offered again next time
    if (replay) router.replace("/");
  }
  const go = (to: number) => setAt(Math.min(Math.max(to, 0), steps.length - 1));

  return <dialog ref={box} className="tour" aria-labelledby="tour-title" onClose={closed} onKeyDown={(e) => {
    if (e.key === "ArrowRight") go(at + 1);
    if (e.key === "ArrowLeft") go(at - 1);
  }}>
    <div className="tour-spot" style={spot ?? { top: "50%", left: "50%", width: 0, height: 0, outline: "none" }}/>
    <div className={`tour-card${spot && spot.top > window.innerHeight / 2 ? " top" : ""}`}>
      <div aria-live="polite">
        <p className="hint">{t("Step {n} of {total}", { n: at + 1, total: steps.length })}</p>
        <h2 id="tour-title">{t(step.title)}</h2>
        <p>{t(step.text)}</p>
        {last && <p className="hint">{t("You can see this tour again from your account menu.")}</p>}
      </div>
      <div className="tour-actions">
        {!last && <button type="button" className="ghost" onClick={() => box.current?.close()}>{t("Skip the tour")}</button>}
        {at > 0 && <button type="button" className="ghost" onClick={() => go(at - 1)}>{t("Back")}</button>}
        <button type="button" ref={next} onClick={() => (last ? box.current?.close() : go(at + 1))}>{last ? t("Finish") : t("Next")}</button>
      </div>
    </div>
  </dialog>;
}
