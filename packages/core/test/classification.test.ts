import { describe, expect, it } from "vitest";
import { classifyDefault, classifySma, parseDefaultRule } from "../src";

describe("classifySma (RBI SMA buckets)", () => {
  it.each([
    [1, "SMA_0"], [30, "SMA_0"],
    [31, "SMA_1"], [60, "SMA_1"],
    [61, "SMA_2"], [90, "SMA_2"],
    [91, "NPA"], [400, "NPA"],
  ])("dpd %i -> %s", (dpd, bucket) => {
    expect(classifySma(dpd)).toBe(bucket);
  });

  it("uses a configurable NPA threshold", () => {
    expect(classifySma(100, 120)).toBe("SMA_2");
    expect(classifySma(121, 120)).toBe("NPA");
  });

  it("rejects accounts that are not overdue", () => {
    expect(() => classifySma(0)).toThrow(RangeError);
    expect(() => classifySma(-3)).toThrow(RangeError);
  });
});

describe("classifyDefault (configurable rule)", () => {
  it("flags by missed EMIs", () => {
    expect(classifyDefault({ missedEmis: 3, dpd: 75 })).toEqual({
      isDefault: true,
      reason: "3 missed EMIs (threshold 3)",
    });
  });

  it("flags by crossing the NPA threshold", () => {
    expect(classifyDefault({ missedEmis: 1, dpd: 95 }).isDefault).toBe(true);
  });

  it("does not flag below both thresholds", () => {
    expect(classifyDefault({ missedEmis: 2, dpd: 45 })).toEqual({ isDefault: false, reason: null });
  });

  it("respects a changed rule", () => {
    expect(classifyDefault({ missedEmis: 2, dpd: 45 }, { missedEmisThreshold: 2, npaDpdThreshold: 90 }).isDefault)
      .toBe(true);
  });

  it("falls back to safe defaults for a malformed stored rule", () => {
    expect(parseDefaultRule({ missedEmisThreshold: "x" })).toEqual({ missedEmisThreshold: 3, npaDpdThreshold: 90 });
  });
});
