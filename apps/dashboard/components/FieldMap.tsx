"use client";
import dynamic from "next/dynamic";
import type { FieldVisit } from "@/lib/types";

// Leaflet touches `window`, so the map renders only in the browser.
const MapInner = dynamic(() => import("./FieldMapInner"), {
  ssr: false,
  loading: () => <div style={{ height: 360, display: "grid", placeItems: "center", color: "var(--muted)" }}>Loading map…</div>,
});

export function FieldMap({ visits }: { visits: FieldVisit[] }) {
  return <MapInner visits={visits} />;
}
