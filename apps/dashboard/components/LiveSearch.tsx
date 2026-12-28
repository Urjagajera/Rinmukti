"use client";
import Form from "next/form";
import { useEffect, useRef, type ComponentProps } from "react";

/** A search form that answers while the reader types. `q` is the search now in the address. The button still works without scripts. */
export function LiveSearch({ q, ...props }: ComponentProps<"form"> & { action: string; q: string }) {
  const form = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    // "Clear" and the back button change the search. Never overwrite what is being typed.
    const box = form.current!.querySelector<HTMLInputElement>("input[type=search]")!;
    if (box !== document.activeElement) box.value = q;
  }, [q]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return <Form {...props} ref={form} replace scroll={false} onSubmit={() => clearTimeout(timer.current)} onInput={(e) => {
    const box = e.target as HTMLInputElement | HTMLSelectElement;
    if (box.type !== "search" && !(box instanceof HTMLSelectElement)) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => form.current?.requestSubmit(), box.type === "search" ? 350 : 0);
  }}/>;
}
