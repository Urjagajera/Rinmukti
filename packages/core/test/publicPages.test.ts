import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { IMPORT_HELP } from "../../../apps/dashboard/lib/help";
import { localize } from "../src";
import { publicTranslator } from "../../../apps/dashboard/lib/i18nPublic";
import { SAMPLE_START, sampleBills, samplePaid, sampleStep, type SampleAction } from "../../../apps/dashboard/lib/sample";

const APP = new URL("../../../apps/dashboard/", import.meta.url);

it("the sample shows one bill of each kind, with reasons that follow from its made-up history", () => {
  for (const today of ["2026-12-25", "2027-03-01"]) {
    const bills = sampleBills(today);
    expect(bills.map((b) => b.band)).toEqual(["HIGH", "MEDIUM", "LOW"]);
    // Average of 14, 20, 30, 34, 38 is 27.2; the last three average 34 against 17 before.
    expect(bills[0]!.reasons.map((r) => publicTranslator("en")(r.key, r.vars))).toEqual([
      "Paid 27 days late on average", "5 of the last 5 bills were late", "17 days slower on the last 3 bills", "Larger than this buyer’s usual bill", "Already 4 days past the due date"]);
    expect(bills.every((b) => b.reasons.length > 0)).toBe(true);
  }
});

it("a sample payment counts only once confirmed, never exceeds the bill, and Start again clears it", () => {
  const step = sampleStep(200_000);
  const run = (...actions: SampleAction[]) => actions.reduce(step, SAMPLE_START);
  const part = run({ do: "send" }, { do: "pay", amount: 100_000 });
  expect(samplePaid(part)).toBe(0);
  const confirmed = step(part, { do: "confirm" });
  expect(samplePaid(confirmed)).toBe(100_000);
  expect(step(confirmed, { do: "confirm" })).toBe(confirmed); // a second confirmation adds nothing
  expect(step(confirmed, { do: "pay", amount: 100_001 })).toBe(confirmed);
  const all = step(step(confirmed, { do: "pay", amount: 100_000 }), { do: "confirm" });
  expect(all.receipts.map((r) => r.no)).toEqual(["SAMPLE-1", "SAMPLE-2"]);
  expect(samplePaid(all)).toBe(200_000);
  expect(step(all, { do: "reset" })).toEqual(SAMPLE_START);
});

it("Help quotes import messages that the import really gives", () => {
  const source = readFileSync(new URL("../src/tableImport.ts", import.meta.url), "utf8");
  for (const { says } of IMPORT_HELP) {
    // Without the column name and the example values.
    const fixed = says.replace(/^[^:]+: /, "").replace(/^"[^"]*" |^\S+ is on \d+ /, "").replace(/\d+$/, "");
    expect([says, source.includes(fixed)]).toEqual([says, true]);
    for (const l of ["hi", "gu"] as const) expect([says, /\b(is|row|date|not)\b/i.test(localize(says, l))]).toEqual([says, false]);
  }
});

it("the public pages read no business and publish no demo sign-in; the sample makes no request", () => {
  const files = readdirSync(new URL("app/(public)/", APP), { recursive: true }).map(String).filter((f) => f.endsWith(".tsx")).map((f) => `app/(public)/${f}`);
  expect(files.length).toBeGreaterThan(4);
  for (const f of [...files, "lib/i18nPublic.ts", "lib/sample.ts", "lib/help.ts", "components/SampleBillCard.tsx"]) {
    const text = readFileSync(new URL(f, APP), "utf8");
    expect([f, /ownerGet|ownerPost|2468|TAPI/.test(text)]).toEqual([f, false]);
    if (/sample/i.test(f)) expect([f, /fetch\(|"use server"|localStorage|\/api\//.test(text)]).toEqual([f, false]);
  }
});
