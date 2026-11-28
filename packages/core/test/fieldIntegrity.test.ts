import { describe, expect, it } from "vitest";
import { assessVisit, haversineMeters, maskPhone, type CheckInEvidence } from "../src";

const RAJKOT = { lat: 22.3039, lng: 70.8022 };
const AHMEDABAD = { lat: 23.0225, lng: 72.5714 };
const at = (iso: string) => new Date(iso);
const checkIn = (over: Partial<CheckInEvidence> = {}): CheckInEvidence => ({
  at: at("2027-01-05T06:00:00Z"),
  position: { lat: 22.305, lng: 70.803 },
  accuracyMeters: 15,
  mocked: false,
  ...over,
});
const base = { borrowerLocation: RAJKOT, previousCheckIn: null, receivedAt: at("2027-01-05T06:00:05Z") };

describe("haversineMeters", () => {
  it("measures Rajkot to Ahmedabad at about 200 km", () => {
    const km = haversineMeters(RAJKOT, AHMEDABAD) / 1000;
    expect(km).toBeGreaterThan(190);
    expect(km).toBeLessThan(205);
  });
});

describe("assessVisit", () => {
  it("trusts a precise check-in near the address", () => {
    const a = assessVisit({ ...base, checkIn: checkIn() });
    expect(a.confidence).toBe("HIGH");
    expect(a.flags).toEqual([]);
    expect(a.distanceMeters).toBeLessThan(300);
  });

  it("flags a mock location as low confidence", () => {
    const a = assessVisit({ ...base, checkIn: checkIn({ mocked: true }) });
    expect(a.confidence).toBe("LOW");
    expect(a.flags[0]!.code).toBe("MOCK_LOCATION");
  });

  it("flags distance from the address by severity", () => {
    expect(assessVisit({ ...base, checkIn: checkIn({ position: { lat: 22.33, lng: 70.80 } }) }).confidence).toBe("MEDIUM");
    expect(assessVisit({ ...base, checkIn: checkIn({ position: AHMEDABAD }) }).confidence).toBe("LOW");
  });

  it("flags impossible travel between check-ins", () => {
    const prev = checkIn({ position: AHMEDABAD, at: at("2027-01-05T05:30:00Z") });
    const a = assessVisit({ ...base, checkIn: checkIn(), previousCheckIn: prev });
    expect(a.flags.find((f) => f.code === "IMPOSSIBLE_TRAVEL")!.detail).toMatch(/in 30 min/);
    expect(a.confidence).toBe("LOW");
  });

  it("accepts plausible travel", () => {
    const prev = checkIn({ position: AHMEDABAD, at: at("2027-01-05T01:00:00Z") });
    expect(assessVisit({ ...base, checkIn: checkIn(), previousCheckIn: prev }).confidence).toBe("HIGH");
  });

  it("notes poor accuracy and a phone clock running ahead", () => {
    const a = assessVisit({ ...base, checkIn: checkIn({ accuracyMeters: 450 }), receivedAt: at("2027-01-05T05:40:00Z") });
    expect(a.flags.map((f) => f.code)).toEqual(["POOR_ACCURACY", "CLOCK_AHEAD"]);
    expect(a.confidence).toBe("MEDIUM");
  });

  it("does not penalise a check-in that synced later (offline)", () => {
    const a = assessVisit({ ...base, checkIn: checkIn(), receivedAt: at("2027-01-05T09:00:00Z") });
    expect(a.confidence).toBe("HIGH");
  });
});

describe("maskPhone", () => {
  it("keeps only the last four digits", () => {
    expect(maskPhone("+910123456789")).toBe("+91 ••••••6789");
  });
});
