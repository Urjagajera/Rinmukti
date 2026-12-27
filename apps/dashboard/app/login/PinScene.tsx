"use client";
import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { CROSSED, Scene } from "@/components/scene/Scene";

/** Each digit of the PIN puts one arch back, and the truck sets off while the PIN is checked. Only the number of digits is read. */
export function PinScene({ className, numbers }: { className?: string; numbers: number[] }) {
  const place = useRef<HTMLSpanElement>(null);
  const [digits, setDigits] = useState(0);
  const { pending } = useFormStatus();
  useEffect(() => {
    const form = place.current!.closest("form")!;
    const count = () => setDigits((form.elements.namedItem("pin") as HTMLInputElement).value.length);
    const clear = () => setDigits(0);
    count(); form.addEventListener("input", count); form.addEventListener("reset", clear);
    return () => { form.removeEventListener("input", count); form.removeEventListener("reset", clear); };
  }, []);
  return <><span ref={place} hidden/><Scene className={className} gone={[3, 4, 5, 6]} filled={Math.min(4, digits)} at={pending ? CROSSED : 15} numbers={numbers} priority/></>;
}
