"use client";
import "leaflet/dist/leaflet.css";
import { CircleMarker, MapContainer, TileLayer, Tooltip } from "react-leaflet";
import type { FieldVisit } from "@/lib/types";

// Reserved status colours; the legend below pairs each with a label.
const COLOR = { HIGH: "#0ca30c", MEDIUM: "#fab219", LOW: "#d03b3b" } as const;
const LABEL = { HIGH: "High confidence", MEDIUM: "Medium confidence", LOW: "Low confidence" } as const;

export default function FieldMapInner({ visits }: { visits: FieldVisit[] }) {
  const center: [number, number] = visits.length
    ? [visits.reduce((s, v) => s + v.lat, 0) / visits.length, visits.reduce((s, v) => s + v.lng, 0) / visits.length]
    : [22.6, 71.9]; // Gujarat
  return (
    <div>
      <MapContainer center={center} zoom={7} scrollWheelZoom={false} style={{ height: 360, borderRadius: 8 }}>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        {visits.map((v) => (
          <CircleMarker
            key={v.visitId}
            center={[v.lat, v.lng]}
            radius={7}
            pathOptions={{ color: "#ffffff", weight: 2, fillColor: COLOR[v.confidence], fillOpacity: 0.95 }}
          >
            <Tooltip>
              <strong>{v.borrowerName}</strong> · {v.city}
              <br />
              {v.agentName} · {LABEL[v.confidence]}
              {v.distanceMeters !== null && (
                <>
                  <br />
                  {v.distanceMeters} m from address
                </>
              )}
              {v.flags.length > 0 && (
                <>
                  <br />
                  {v.flags[0]}
                </>
              )}
            </Tooltip>
          </CircleMarker>
        ))}
      </MapContainer>
      <div style={{ display: "flex", gap: 16, marginTop: 8, flexWrap: "wrap" }} aria-label="Legend">
        {(["HIGH", "MEDIUM", "LOW"] as const).map((k) => (
          <span key={k} className="status" style={{ fontWeight: 400, color: "var(--text-2)" }}>
            <span className="dot" style={{ background: COLOR[k] }} aria-hidden />
            {LABEL[k]} ({visits.filter((v) => v.confidence === k).length})
          </span>
        ))}
      </div>
    </div>
  );
}
