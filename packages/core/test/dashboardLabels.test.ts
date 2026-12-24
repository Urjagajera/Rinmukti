import { expect, it } from "vitest";
import { translator, TRANSLATIONS } from "../../../apps/dashboard/lib/i18n";

it("every dashboard label has Hindi and Gujarati text with the same placeholders", () => {
  const slots = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
  for (const [en, hi, gu] of TRANSLATIONS) {
    expect([en, slots(hi)]).toEqual([en, slots(en)]);
    expect([en, slots(gu)]).toEqual([en, slots(en)]);
    expect([en, /[\u0A80-\u0AFF]/.test(hi), /[\u0900-\u0963\u0966-\u097F]/.test(gu)]).toEqual([en, false, false]); // columns not swapped
  }
  expect(new Set(TRANSLATIONS.map(([en]) => en)).size).toBe(TRANSLATIONS.length);
});

it("fills in values, and falls back to English", () => {
  expect(translator("hi")("{n} days late", { n: 5 })).toBe("5 दिन देर");
  expect(translator("gu")("{amount} owed", { amount: "₹{n}" })).toBe("₹{n} બાકી");
  expect(translator("hi")("Not in the table" as never)).toBe("Not in the table");
});
