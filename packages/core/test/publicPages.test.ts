import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { IMPORT_HELP } from "../../../apps/dashboard/lib/help";
import { localize } from "../src";
import { SAMPLE_START, sampleForecast, sampleStep, type SampleAction } from "../../../apps/dashboard/lib/sample";

const APP = new URL("../../../apps/dashboard/", import.meta.url);

const WEEK = Array.from({ length: 7 }, (_, i) => `2026-12-${28 + i}`).map((d) => (d > "2026-12-31" ? `2027-01-0${Number(d.slice(8)) - 31}` : d));

it.each(WEEK)("the sample tells the same story whichever day it is opened (%s)", (today) => {
  const f = sampleForecast(today, []), s = f.shortfall!;
  expect(new Date(s.by).getUTCDay()).toBe(6);
  const ahead = (Date.parse(s.by) - Date.parse(today)) / 86_400_000;
  expect(ahead).toBeGreaterThanOrEqual(4);
  expect(ahead).toBeLessThanOrEqual(10);
  expect([f.level, f.startBalance, s.missing, f.expected.gap]).toEqual(["short", 1_100_000, 180_350, 180_350]);
  expect([s.coming.length, s.coming.reduce((n, c) => n + c.amount, 0)]).toEqual([4, 639_650]);
  expect(s.going.map((g) => [g.name, g.amount])).toEqual([["Wages", 120_000], ["Main supplier", 1_800_000]]);
  expect(s.canHelp.map((c) => [c.buyerName, c.amount, (Date.parse(today) - Date.parse(c.oldestDue)) / 86_400_000])).toEqual([["Navkar Exports", 277_340, 24], ["Shree Stores", 227_920, 24], ["Om Supplies", 96_400, 9]]);
  expect(sampleForecast(today, ["navkar"]).level).toBe("ok");
  expect(sampleForecast(today, ["om"]).shortfall).toMatchObject({ missing: 83_950 });
  expect(sampleForecast(today, ["om", "shree"]).level).toBe("ok");
});

it("a sample payment counts only once confirmed, only once, and Start again clears it", () => {
  const run = (...actions: SampleAction[]) => actions.reduce(sampleStep, SAMPLE_START);
  const waiting = run({ do: "pick", who: "navkar" }, { do: "send" }, { do: "pay" });
  expect(waiting).toMatchObject({ stage: "unconfirmed", paid: [] });
  const confirmed = sampleStep(waiting, { do: "confirm" });
  expect(confirmed).toMatchObject({ paid: ["navkar"] });
  expect(sampleStep(confirmed, { do: "confirm" })).toBe(confirmed); // a second confirmation adds nothing
  expect(run({ do: "pick", who: "navkar" }, { do: "pay" }).stage).toBe("look"); // nobody pays before they are asked
  expect(run({ do: "send" })).toEqual(SAMPLE_START); // nobody is chosen
  expect(run({ do: "pick", who: "om" }, { do: "pick", who: "om" }).who).toBe(null); // tapped again
  expect(sampleStep(waiting, { do: "pick", who: "om" })).toBe(waiting); // not while a payment is on its way
  expect(sampleStep(waiting, { do: "back" })).toMatchObject({ who: null, stage: "look", paid: [] });
  expect(sampleStep(confirmed, { do: "reset" })).toEqual(SAMPLE_START);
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
  for (const f of [...files, "lib/i18nPublic.ts", "lib/sample.ts", "lib/help.ts", "lib/cashWords.ts", "components/today/SamplePhone.tsx", "components/today/CashParts.tsx"]) {
    const text = readFileSync(new URL(f, APP), "utf8");
    expect([f, /ownerGet|ownerPost|2468|TAPI/.test(text)]).toEqual([f, false]);
    if (/sample/i.test(f)) expect([f, /fetch\(|"use server"|localStorage|\/api\//.test(text)]).toEqual([f, false]);
  }
});
