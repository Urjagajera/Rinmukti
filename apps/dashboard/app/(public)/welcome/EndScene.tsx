"use client";
import { useEffect, useRef, useState } from "react";
import { CROSSED, Scene, WAITS } from "@/components/scene/Scene";
import { SAMPLE_NUMBERS } from "@/lib/sample";

/** The last picture: the arch lands and the truck crosses once the reader has scrolled to it. */
export function EndScene({ className }: { className?: string }) {
  const place = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const watch = new IntersectionObserver(([e]) => { if (e!.isIntersecting) { setSeen(true); watch.disconnect(); } }, { threshold: 0.6 });
    watch.observe(place.current!);
    return () => watch.disconnect();
  }, []);
  return <div ref={place}><Scene className={className} gone={[6]} filled={+seen} at={seen ? CROSSED : WAITS} numbers={SAMPLE_NUMBERS}/></div>;
}
