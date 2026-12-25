"use client";
import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { useLabels } from "./LabelsProvider";

/** Less-used pages and account actions. Closes on a page change, a click elsewhere, or Escape. */
export function MoreMenu({ label, children }: { label: React.ReactNode; children: React.ReactNode }) {
  const box = useRef<HTMLDetailsElement>(null);
  const path = usePathname();
  const { t } = useLabels();
  useEffect(() => {
    if (box.current) box.current.open = false;
  }, [path]);
  useEffect(() => {
    const away = (e: MouseEvent) => {
      if (box.current?.open && !box.current.contains(e.target as Node)) box.current.open = false;
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !box.current?.open) return;
      box.current.open = false;
      box.current.querySelector("summary")?.focus();
    };
    document.addEventListener("click", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("click", away);
      document.removeEventListener("keydown", esc);
    };
  }, []);
  return (
    <details className="more" ref={box}>
      <summary aria-label={t("Account menu")}>{label}</summary>
      <div className="more-panel">{children}</div>
    </details>
  );
}
