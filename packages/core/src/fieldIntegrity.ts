/**
 * Field integrity: how much a manager can trust that a visit really happened where and when the
 * agent says. A GPS stamp alone proves little (fake-GPS apps are easy to install), so several
 * independent signals are combined and each one is explained.
 */

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface CheckInEvidence {
  at: Date;
  position: GeoPoint;
  accuracyMeters: number | null;
  /** Android reports whether the location came from a mock-location app. */
  mocked: boolean | null;
}

export interface VisitAssessmentInput {
  checkIn: CheckInEvidence;
  borrowerLocation: GeoPoint | null;
  /** The same agent's previous check-in, if any. */
  previousCheckIn: CheckInEvidence | null;
  /** Server receive time; a large gap from the device time means the action was queued offline. */
  receivedAt: Date;
}

export type Confidence = "HIGH" | "MEDIUM" | "LOW";

export interface IntegrityFlag {
  code: "MOCK_LOCATION" | "FAR_FROM_ADDRESS" | "IMPOSSIBLE_TRAVEL" | "POOR_ACCURACY" | "NO_ADDRESS_LOCATION" | "CLOCK_AHEAD";
  severity: "HIGH" | "MEDIUM" | "LOW";
  detail: string;
}

export interface VisitAssessment {
  confidence: Confidence;
  distanceMeters: number | null;
  flags: IntegrityFlag[];
}

export const FIELD_INTEGRITY_LIMITS = {
  /** Pin-code / address coordinates are approximate, so allow a generous radius. */
  nearAddressMeters: 1500,
  farFromAddressMeters: 5000,
  maxPlausibleSpeedKmh: 120,
  poorAccuracyMeters: 200,
  maxClockAheadMinutes: 5,
};

/** Great-circle distance in metres. */
export function haversineMeters(a: GeoPoint, b: GeoPoint): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function assessVisit(input: VisitAssessmentInput, limits = FIELD_INTEGRITY_LIMITS): VisitAssessment {
  const flags: IntegrityFlag[] = [];
  const { checkIn } = input;

  if (checkIn.mocked) {
    flags.push({ code: "MOCK_LOCATION", severity: "HIGH", detail: "Phone reported the location as coming from a mock-location app" });
  }

  let distance: number | null = null;
  if (input.borrowerLocation) {
    distance = Math.round(haversineMeters(checkIn.position, input.borrowerLocation));
    if (distance > limits.farFromAddressMeters) {
      flags.push({ code: "FAR_FROM_ADDRESS", severity: "HIGH", detail: `${(distance / 1000).toFixed(1)} km from the borrower's address` });
    } else if (distance > limits.nearAddressMeters) {
      flags.push({ code: "FAR_FROM_ADDRESS", severity: "MEDIUM", detail: `${(distance / 1000).toFixed(1)} km from the borrower's address` });
    }
  } else {
    flags.push({ code: "NO_ADDRESS_LOCATION", severity: "LOW", detail: "Borrower's address has no map location to compare with" });
  }

  if (input.previousCheckIn) {
    const km = haversineMeters(input.previousCheckIn.position, checkIn.position) / 1000;
    const hours = (checkIn.at.getTime() - input.previousCheckIn.at.getTime()) / 3_600_000;
    if (hours > 0 && km > 1) {
      const speed = km / hours;
      if (speed > limits.maxPlausibleSpeedKmh) {
        flags.push({
          code: "IMPOSSIBLE_TRAVEL",
          severity: "HIGH",
          detail: `${km.toFixed(1)} km from the previous check-in in ${Math.round(hours * 60)} min (${Math.round(speed)} km/h)`,
        });
      }
    } else if (hours <= 0 && km > 1) {
      flags.push({ code: "IMPOSSIBLE_TRAVEL", severity: "HIGH", detail: "Check-in time is not after the previous check-in" });
    }
  }

  if (checkIn.accuracyMeters !== null && checkIn.accuracyMeters > limits.poorAccuracyMeters) {
    flags.push({ code: "POOR_ACCURACY", severity: "LOW", detail: `GPS accuracy only ±${Math.round(checkIn.accuracyMeters)} m` });
  }

  const aheadMin = (checkIn.at.getTime() - input.receivedAt.getTime()) / 60_000;
  if (aheadMin > limits.maxClockAheadMinutes) {
    flags.push({ code: "CLOCK_AHEAD", severity: "MEDIUM", detail: `Phone clock is ${Math.round(aheadMin)} min ahead of the server` });
  }

  const confidence: Confidence = flags.some((f) => f.severity === "HIGH")
    ? "LOW"
    : flags.some((f) => f.severity === "MEDIUM")
      ? "MEDIUM"
      : "HIGH";
  return { confidence, distanceMeters: distance, flags };
}

/** Shows only the last 4 digits: +91 ••••••6789 */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return `+91 ••••••${digits.slice(-4)}`;
}
