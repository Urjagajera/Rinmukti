import { expect, it } from "vitest";
import { translator, TRANSLATIONS } from "../../../apps/dashboard/lib/i18n";
import { BUYER_TRANSLATIONS } from "../../api/src/buyerWords";
import { MESSAGES, type Row } from "../src";
import { PUBLIC_TRANSLATIONS } from "../../../apps/dashboard/lib/i18nPublic";
import { CASH_TRANSLATIONS } from "../../../apps/dashboard/lib/cashWords";

it.each([["dashboard", TRANSLATIONS], ["public", PUBLIC_TRANSLATIONS], ["cash picture", CASH_TRANSLATIONS], ["buyer page", BUYER_TRANSLATIONS], ["message", MESSAGES]] as Array<[string, ReadonlyArray<Row>]>)("every %s label has Hindi and Gujarati text with the same placeholders", (_, rows) => {
  const slots = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
  for (const [en, hi, gu] of rows) {
    expect([en, slots(hi)]).toEqual([en, slots(en)]);
    expect([en, slots(gu)]).toEqual([en, slots(en)]);
    expect([en, /[\u0A80-\u0AFF]/.test(hi), /[\u0900-\u0963\u0966-\u097F]/.test(gu)]).toEqual([en, false, false]); // columns not swapped
  }
  expect(new Set(rows.map(([en]) => en)).size).toBe(rows.length);
});

it("fills in values, and falls back to English", () => {
  expect(translator("hi")("{n} days late", { n: 5 })).toBe("5 दिन देर");
  expect(translator("gu")("{amount} owed", { amount: "₹{n}" })).toBe("₹{n} બાકી");
  expect(translator("hi")("Not in the table" as never)).toBe("Not in the table");
});
