import { describe, expect, it } from "vitest";
import { cashStory, threadWords, when } from "../../../apps/dashboard/lib/cashWords";
import { toThreads } from "../../../apps/dashboard/lib/threads";
import { forecastCash, type OpenBill } from "../src/cashForecast";

const TODAY = "2026-12-28"; // a Monday
const bill = (id: number, code: string, name: string, owed: number, dueDate: string, expectedOn: string | null, band: OpenBill["band"] = "LOW"): OpenBill =>
  ({ invoiceId: id, buyerCode: code, buyerName: name, owed, dueDate, expectedOn, band, promised: false, disputed: false });
const pay = (id: number, name: string, amount: number, firstDue: string) => ({ id, name, amount, firstDue, repeats: "once" as const, paidThrough: null });
const forecast = (over: Partial<Parameters<typeof forecastCash>[0]> = {}) => forecastCash({
  today: TODAY, startBalance: 1_100_000, keepAtLeast: 0, weeksAhead: 8,
  outgoings: [pay(1, "Wages", 120_000, "2026-12-30"), pay(2, "Mahavir Traders", 1_800_000, "2027-01-02")],
  bills: [
    bill(1, "A", "Asha Mart", 639_650, "2026-12-20", "2027-01-01"),
    bill(2, "N", "Navkar Exports", 277_340, "2026-12-04", null), bill(3, "O", "Om Supplies", 96_400, "2026-12-19", null),
  ],
  ...over,
});

describe("which day", () => {
  it("says today, tomorrow, a weekday within the week, then a date", () => {
    expect(["2026-12-28", "2026-12-29", "2027-01-02", "2027-01-03", "2027-01-04"].map((d) => when(d, TODAY, "en"))).toEqual(["today", "tomorrow", "on Saturday", "on Sunday", "on 4 Jan"]);
  });
});

describe("what the screen says about cash", () => {
  it("names the amount, the day, and what makes it", () => {
    expect(cashStory(forecast(), {}, "en")).toEqual({ title: "You’ll be ₹1,80,350 short on Saturday", text: "Your payments come to ₹19,20,000. You’ll have ₹17,39,650.", more: null });
  });

  it("says short today, not a weekday, and still draws when nothing is coming in", () => {
    const f = forecast({ outgoings: [pay(1, "Rent", 1_500_000, TODAY)], bills: [] });
    expect(cashStory(f, {}, "en").title).toBe("You’ll be ₹4,00,000 short today");
    const rows = toThreads(f.shortfall!, f.startBalance, f.keepAtLeast, threadWords(TODAY, "en"));
    expect(rows).toMatchObject({ sources: [{ id: "bank" }], bills: [{ name: "Rent", note: "today" }], helpers: [] });
  });

  it("explains a balance that is already below zero", () => {
    const f = forecast({ startBalance: -1_400_000, outgoings: [], bills: [] });
    expect(cashStory(f, {}, "en")).toMatchObject({ title: "You’ll be ₹14,00,000 short today", text: "Counting what fell due since you entered your balance, you are already ₹14,00,000 below zero. No due bill can cover this." });
    const more = forecast({ startBalance: -10_000, outgoings: [pay(1, "Rent", 90_000, TODAY)], bills: [] });
    expect(cashStory(more, {}, "en").text).toBe("Counting what fell due since you entered your balance, you are already ₹10,000 below zero. Your payments come to ₹90,000. You’ll have -₹10,000. No due bill can cover this.");
  });

  it("says so when no buyer can help", () => {
    expect(cashStory(forecast({ bills: [] }), {}, "en").text).toMatch(/No due bill can cover this\.$/);
  });

  it("mentions the money the owner wants to keep", () => {
    expect(cashStory(forecast({ keepAtLeast: 50_000 }), {}, "en")).toMatchObject({ title: "You’ll be ₹2,30,350 short on Saturday", text: "Your payments come to ₹19,20,000 and you want to keep ₹50,000. You’ll have ₹17,39,650." });
  });

  it("previews a buyer who can cover it, and one who cannot", () => {
    expect(cashStory(forecast(), { who: "N" }, "en")).toMatchObject({ title: "You’re covered on Saturday if Navkar Exports pays", text: "They already owe you ₹2,77,340. You’d have ₹96,990 left over." });
    expect(cashStory(forecast(), { who: "O" }, "en")).toMatchObject({ title: "You’d still be ₹83,950 short if Om Supplies pays", text: "They owe you ₹96,400. Ask another buyer too." });
  });

  it("goes back to the shortage when the chosen buyer has just paid", () => {
    expect(cashStory(forecast(), { who: "gone" }, "en")).toEqual(cashStory(forecast(), {}, "en"));
  });

  it("warns when a later day is worse", () => {
    const f = forecast({ outgoings: [pay(1, "Wages", 120_000, "2026-12-30"), pay(2, "Mahavir Traders", 1_800_000, "2027-01-02"), pay(3, "Rent", 90_000, "2027-01-09")] });
    expect(cashStory(f, {}, "en").more).toBe("Without more money, it grows to ₹2,70,350 on 9 Jan.");
  });

  it("says could be when only likely-late buyers are the risk", () => {
    const f = forecast({ bills: [bill(1, "A", "Asha Mart", 900_000, "2026-12-20", "2027-01-01", "HIGH")] });
    expect(f.level).toBe("at_risk");
    expect(cashStory(f, {}, "en")).toMatchObject({ title: "You could be ₹8,20,000 short on Saturday", text: "This happens only if buyers who are likely to pay late don’t pay. Your payments come to ₹19,20,000. You’d have ₹11,00,000." });
  });

  it("says covered, and says when a gap has just closed", () => {
    const f = forecast({ startBalance: 2_500_000 });
    expect(cashStory(f, {}, "en")).toMatchObject({ title: "You’re covered until 21 Feb", text: "You can make every payment you entered, even if buyers who are likely to pay late don’t pay." });
    expect(cashStory(f, { closed: true }, "en").title).toBe("The gap is closed. You’re covered until 21 Feb");
  });

  it("fills every sentence in Hindi and Gujarati", () => {
    for (const lang of ["hi", "gu"] as const) for (const f of [forecast(), forecast({ keepAtLeast: 50_000 }), forecast({ startBalance: 2_500_000 })]) for (const who of [undefined, "N", "O"]) {
      const s = cashStory(f, { who, closed: true }, lang);
      expect(`${s.title} ${s.text} ${s.more ?? ""}`).not.toMatch(/[{}]|\b(you|short|on|if)\b/i);
    }
  });
});
