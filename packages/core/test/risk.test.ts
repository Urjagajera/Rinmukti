import { describe, expect, it } from "vitest";
import {
  computePriority,
  decideChannel,
  DEFAULT_RISK_CONFIG,
  formatInr,
  parseRiskConfig,
  scoreRisk,
  type RiskInput,
} from "../src";

const base: RiskInput = {
  dpd: 10,
  missedEmis: 1,
  overdueAmount: 3000,
  emiAmount: 3000,
  daysSinceLastPayment: 40,
  emisPaid: 12,
  brokenPromises: 0,
  sentiment: null,
};

describe("scoreRisk", () => {
  it("scores a mildly late, long-paying borrower as low risk", () => {
    const r = scoreRisk(base);
    expect(r.band).toBe("LOW");
    expect(r.score).toBeLessThan(35);
  });

  it("scores a long-unpaid early defaulter as high risk", () => {
    const r = scoreRisk({ ...base, dpd: 150, missedEmis: 5, daysSinceLastPayment: null, emisPaid: 0 });
    expect(r.band).toBe("HIGH");
    expect(r.reasons.map((x) => x.factor)).toEqual(
      expect.arrayContaining(["dpd", "missed_emis", "payment_recency", "early_delinquency"]),
    );
  });

  it("explains every point: reasons add up to the score, largest first", () => {
    const r = scoreRisk({ ...base, dpd: 75, missedEmis: 3, brokenPromises: 1, sentiment: -0.5 });
    const sum = Math.round(r.reasons.reduce((s, x) => s + x.points, 0) * 10) / 10;
    expect(r.score).toBe(sum);
    const pts = r.reasons.map((x) => x.points);
    expect([...pts].sort((a, b) => b - a)).toEqual(pts);
    expect(r.reasons.every((x) => x.text.length > 0)).toBe(true);
  });

  it("steps DPD points up at each RBI bucket and names the bucket", () => {
    const pts = (dpd: number) => scoreRisk({ ...base, dpd }).reasons.find((x) => x.factor === "dpd")!;
    expect(pts(30).points).toBe(10.5);
    expect(pts(31).points).toBe(15.8);
    expect(pts(61).points).toBe(24.5);
    expect(pts(91).points).toBe(35);
    expect(pts(61).text).toBe("61 days past due (SMA-2)");
    expect(scoreRisk({ ...base, dpd: 100, npaDpdThreshold: 120 }).reasons[0]!.text).toMatch(/SMA-2/);
  });

  it("caps broken promises and the total at 100", () => {
    const r = scoreRisk({
      ...base, dpd: 999, missedEmis: 30, daysSinceLastPayment: null, emisPaid: 0, brokenPromises: 10, sentiment: -1,
    });
    expect(r.reasons.find((x) => x.factor === "broken_promises")!.points).toBe(16);
    expect(r.score).toBeLessThanOrEqual(100);
  });

  it("ignores positive sentiment rather than rewarding it", () => {
    expect(scoreRisk({ ...base, sentiment: 0.9 }).score).toBe(scoreRisk(base).score);
  });

  it("follows configured weights", () => {
    const cfg = { ...DEFAULT_RISK_CONFIG, weights: { ...DEFAULT_RISK_CONFIG.weights, dpd: 0 } };
    expect(scoreRisk(base, cfg).reasons.some((x) => x.factor === "dpd")).toBe(false);
  });
});

describe("decideChannel", () => {
  it("sends high risk to the field and low risk to digital", () => {
    expect(decideChannel({ band: "HIGH" }, 1000).channel).toBe("FIELD");
    expect(decideChannel({ band: "LOW" }, 900000).channel).toBe("DIGITAL");
  });
  it("sends SMA-2 and NPA accounts to the field even when their score is low", () => {
    const d = decideChannel({ band: "LOW" }, 2000, DEFAULT_RISK_CONFIG, "SMA_2");
    expect(d.channel).toBe("FIELD");
    expect(d.reason).toMatch(/SMA-2/);
    expect(decideChannel({ band: "LOW" }, 2000, DEFAULT_RISK_CONFIG, "SMA_1").channel).toBe("DIGITAL");
    const strict = { ...DEFAULT_RISK_CONFIG, fieldFromBucket: "NPA" as const };
    expect(decideChannel({ band: "LOW" }, 2000, strict, "SMA_2").channel).toBe("DIGITAL");
  });
  it("routes medium risk by overdue amount", () => {
    expect(decideChannel({ band: "MEDIUM" }, 25000).channel).toBe("FIELD");
    expect(decideChannel({ band: "MEDIUM" }, 24999).channel).toBe("DIGITAL");
  });
});

describe("computePriority", () => {
  it("boosts accounts about to become NPA", () => {
    const p = computePriority({ score: 50 }, { dpd: 88, overdueAmount: 1000 });
    expect(p.boosts[0]).toMatchObject({ factor: "npa_urgency", points: 15, text: "Becomes NPA in 3 days" });
  });
  it("boosts accounts about to roll into the next SMA bucket", () => {
    expect(computePriority({ score: 10 }, { dpd: 29, overdueAmount: 500 }).boosts[0]!.text).toBe("Moves to SMA-1 in 2 days");
    expect(computePriority({ score: 10 }, { dpd: 60, overdueAmount: 500 }).boosts[0]!.text).toBe("Moves to SMA-2 in 1 day");
  });
  it("adds no urgency in the middle of a bucket", () => {
    expect(computePriority({ score: 10 }, { dpd: 45, overdueAmount: 500 }).boosts).toEqual([]);
  });
  it("ranks larger overdue higher, but only up to 15 points", () => {
    const small = computePriority({ score: 40 }, { dpd: 45, overdueAmount: 5000 }).priority;
    const big = computePriority({ score: 40 }, { dpd: 45, overdueAmount: 5_000_000 }).priority;
    expect(big).toBeGreaterThan(small);
    expect(big).toBe(55);
  });
});

describe("helpers", () => {
  it("formats rupees with Indian grouping", () => {
    expect(formatInr(1234567)).toBe("12,34,567");
  });
  it("falls back to defaults for a malformed stored config", () => {
    expect(parseRiskConfig("nonsense")).toEqual(DEFAULT_RISK_CONFIG);
    expect(parseRiskConfig({ weights: { dpd: -5 } }).weights.dpd).toBe(35);
  });
});
