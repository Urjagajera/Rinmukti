import { describe, expect, it } from "vitest";
import {
  DEFAULT_SELLER_SETTINGS,
  deepMerge,
  planReminders,
  resolveSellerSettings,
  sellerSettingsInput,
} from "../src";

describe("seller settings", () => {
  it("defaults when nothing is stored, and later layers win key by key", () => {
    expect(resolveSellerSettings({})).toEqual(DEFAULT_SELLER_SETTINGS);
    const s = resolveSellerSettings({
      contact: [{ hours: { start: "09:00" } }, { capsPerBuyer: { perWeek: 2 } }],
      collections: [{ cashView: { ageingBucketDays: [30, 90] } }],
    });
    expect(s.contact.hours).toEqual({ start: "09:00", end: "19:00" });
    expect(s.contact.capsPerBuyer).toEqual({ perDay: 1, perWeek: 2 });
    expect(s.collections.cashView.ageingBucketDays).toEqual([30, 90]);
    expect(s.collections.cashView.weeksAhead).toBe(4);
  });

  it("falls back to the layer below for a bad stored value instead of failing", () => {
    const s = resolveSellerSettings({
      schedule: [{ HIGH: [{ offsetDays: 0, tone: "SHOUT" }] }],
      collections: [{ paymentLinkValidDays: -1, cashView: { ageingBucketDays: [60, 30] } }],
    });
    expect(s.schedule.HIGH).toEqual(DEFAULT_SELLER_SETTINGS.schedule.HIGH);
    expect(s.collections.paymentLinkValidDays).toBe(3);
    expect(s.collections.cashView.ageingBucketDays).toEqual([15, 30, 60]);
  });

  it("replaces arrays rather than merging them", () => {
    expect(deepMerge({ a: [1, 2, 3], b: { c: 1 } }, { a: [9], b: { d: 2 } })).toEqual({ a: [9], b: { c: 1, d: 2 } });
  });

  it("checks what the owner submits strictly, with a reason", () => {
    const bad = (x: unknown) => {
      const r = sellerSettingsInput.safeParse(x);
      return r.success ? null : r.error.issues[0]!.message;
    };
    expect(bad({})).toBe("nothing to change");
    expect(bad({ contact: { hours: { start: "19:00", end: "10:00" }, workingDays: [1], capsPerBuyer: { perDay: 1, perWeek: 3 } } }))
      .toBe("reminders must start before they end");
    expect(bad({ contact: { hours: { start: "10:00", end: "19:00" }, workingDays: [1], capsPerBuyer: { perDay: 3, perWeek: 2 } } }))
      .toBe("the weekly limit cannot be below the daily limit");
    const step = { offsetDays: 0, tone: "FIRM" };
    expect(bad({ schedule: { HIGH: [step, step], MEDIUM: [step], LOW: [step] } })).toBe("two reminders on the same day");
    expect(bad({ latePay: { bands: { high: 40, medium: 60 }, graceDays: 3, overdueFloor: { mediumAfterDays: 3, highAfterDays: 30 } } }))
      .toBe("'Watch' must start below 'Likely late'");
    expect(bad({ unknownSection: 1, contact: undefined })).toBe("nothing to change");
  });

  it("plans reminders from the seller's schedule, sorted, with the MSMED notice still added", () => {
    const schedule = {
      ...DEFAULT_SELLER_SETTINGS.schedule,
      LOW: [{ offsetDays: 2, tone: "FIRM" as const }, { offsetDays: -1, tone: "FRIENDLY" as const }],
    };
    const ok = sellerSettingsInput.parse({ schedule });
    const steps = planReminders("2026-12-20", "LOW", "2027-01-10", ok.schedule);
    expect(steps.filter((s) => s.tone !== "STATUTORY").map((s) => [s.offsetDays, s.tone])).toEqual([
      [-1, "FRIENDLY"],
      [2, "FIRM"],
    ]);
    expect(steps.some((s) => s.tone === "STATUTORY")).toBe(true);
  });
});
