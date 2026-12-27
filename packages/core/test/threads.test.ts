import { describe, expect, it } from "vitest";
import { countThreads, layoutThreads, toThreads, type Box, type Row, type ThreadsInput } from "../../../apps/dashboard/lib/threads";
import type { Shortfall } from "../src/cashForecast";

const row = (id: string, amount: number): Row => ({ id, name: id, note: "", amount });
/** The picture Heet approved. */
const DEMO: ThreadsInput = {
  sources: [row("bank", 1_100_000), row("four", 639_650)], bills: [row("wages", 120_000), row("supplier", 1_800_000)], missing: 180_350,
  helpers: [row("navkar", 277_340), row("shree", 227_920), row("om", 96_400)],
};
const FULL: ThreadsInput = {
  sources: ["a", "b", "c", "d"].map((i, k) => row(i, 100_000 * (k + 1))), bills: ["w", "x", "y", "z"].map((i, k) => row(i, 300_000 + k)), missing: 200_006,
  helpers: ["h1", "h2", "h3", "h4", "h5"].map((i, k) => row(i, 250_000 - k * 40_000)),
};
const total = (rows: Row[], of: Record<string, number>) => rows.reduce((n, r) => n + of[r.id]!, 0);
const overlap = (a: Box, b: Box) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;

describe("how many threads", () => {
  it("money in plus the gap equals what has to be paid, and nothing vanishes", () => {
    for (const input of [DEMO, FULL, { ...DEMO, sources: [row("bank", 500), row("big", 50_000_000)], bills: [row("rent", 700), row("x", 50_100_000)], missing: 100_200 }]) {
      const c = countThreads(input);
      expect(total(input.sources, c.of) + c.gap).toBe(total(input.bills, c.of));
      for (const r of [...input.sources, ...input.bills, ...input.helpers]) expect(c.of[r.id]).toBeGreaterThan(0);
      expect(c.gap).toBeGreaterThan(0);
    }
  });

  it("a buyer who owes more than the gap has threads to spare; one who owes less cannot fill it", () => {
    const c = countThreads(DEMO);
    expect(c.of.navkar!).toBeGreaterThan(c.gap);
    expect(c.of.om!).toBeLessThan(c.gap);
  });
});

describe("where everything goes", () => {
  const SIZES = [[328, 440], [358, 520], [1000, 560], [1300, 680]] as const;

  it.each(SIZES)("keeps every label apart and inside a %i by %i picture", (w, h) => {
    for (const input of [DEMO, FULL]) for (const who of [null, input.helpers[0]!.id, input.helpers.at(-1)!.id]) for (const moment of ["ask", "phone", "bills", "sources", "have"] as const) {
      const l = layoutThreads(input, { moment, who, joined: who !== null }, w, h);
      expect(l.h).toBeGreaterThanOrEqual(h);
      const boxes = Object.entries(l.labels);
      for (const [id, b] of boxes) expect([moment, id, b.x >= 0 && b.y >= 0 && b.x + b.w <= w + 0.5 && b.y + b.h <= l.h + 0.5]).toEqual([moment, id, true]);
      for (const [i, [a, x]] of boxes.entries()) for (const [b, y] of boxes.slice(i + 1)) expect([moment, w, a, b, overlap(x, y)]).toEqual([moment, w, a, b, false]);
      expect(l.threads.every((t) => t.path.length === 8 && t.path.every(Number.isFinite))).toBe(true);
    }
  });

  it("keeps the same threads in every moment, so they can move from one picture to the next", () => {
    const ids = (["have", "sources", "bills", "ask", "phone"] as const).map((moment) => layoutThreads(DEMO, { moment, who: null, joined: false }, 1000, 560).threads.map((t) => `${t.id}${t.k}`).join());
    expect(new Set(ids).size).toBe(1);
  });

  it("counts a buyer's money only once they have been asked", () => {
    for (const moment of ["have", "sources", "bills"] as const) expect(layoutThreads(DEMO, { moment, who: "navkar", joined: true }, 1000, 560)).toMatchObject({ missing: 180_350, left: 0 });
  });

  it.each(SIZES)("keeps the total beside the threads, not on them, at %i by %i", (w, h) => {
    for (const l of [DEMO, FULL].map((input) => layoutThreads(input, { moment: "sources", who: null, joined: false }, w, h))) for (const t of l.threads.filter((x) => x.alpha > 0)) for (let q = 0; q <= 1; q += 0.02) {
      const [x0, y0, x1, y1, x2, y2, x3, y3] = t.path as [number, number, number, number, number, number, number, number], r = 1 - q, box = l.labels.sum!;
      const x = r ** 3 * x0 + 3 * r * r * q * x1 + 3 * r * q * q * x2 + q ** 3 * x3, y = r ** 3 * y0 + 3 * r * r * q * y1 + 3 * r * q * q * y2 + q ** 3 * y3;
      expect(x > box.x && x < box.x + box.w && y > box.y && y < box.y + box.h).toBe(false);
    }
  });

  it("closes the gap when the buyer owes enough, and says exactly what is left either way", () => {
    const at = (who: string | null) => layoutThreads(DEMO, { moment: "ask", who, joined: who !== null }, 1000, 560);
    expect(at(null)).toMatchObject({ missing: 180_350, left: 0 });
    expect(at(null).holes.length).toBeGreaterThan(0);
    expect(at("navkar")).toMatchObject({ missing: 0, left: 96_990, holes: [] });
    expect(at("om")).toMatchObject({ missing: 83_950, left: 0 });
    expect(at("om").holes.length).toBeGreaterThan(0);
  });

  it("draws a shortage with nothing coming in and nobody to ask", () => {
    const l = layoutThreads({ sources: [], bills: [row("rent", 5000)], missing: 5000, helpers: [] }, { moment: "ask", who: null, joined: false }, 328, 440);
    expect(l.threads).toEqual([]);
    expect(l.holes).toHaveLength(1);
    expect(Object.keys(l.labels)).not.toContain("head:helpers");
  });
});

describe("from the forecast to the picture", () => {
  const words = { bank: "Bank", keep: "Keep", overdrawn: "Overdrawn", buyers: (n: number) => `${n} buyers`, others: (n: number) => `${n} others`, by: (d: string) => `by ${d}`, on: (d: string) => d, late: (d: string) => `due ${d}` };
  const buyer = (k: number, amount = 1000 * (k + 1)) => ({ buyerCode: `B${k}`, buyerName: `Buyer ${k}`, amount, on: `2027-01-0${k + 1}` });
  const short = (o: Partial<Shortfall>): Shortfall => ({ by: "2027-01-08", missing: 0, coming: [], going: [{ name: "Rent", amount: 9000, on: "2027-01-08" }], canHelp: [], ...o });
  const sums = (t: ThreadsInput) => { const s = (r: Row[]) => r.reduce((n, x) => n + x.amount, 0); return [s(t.sources) + t.missing, s(t.bills)]; };

  it("groups long lists without losing a rupee", () => {
    const going = [500, 9000, 700, 800, 600].map((amount, k) => ({ name: `Pay ${k}`, amount, on: `2027-01-0${k + 1}` }));
    const t = toThreads(short({ coming: [0, 1, 2, 3].map((k) => buyer(k)), going, missing: 600 }), 1000, 0, words);
    expect(t.sources.map((r) => [r.name, r.amount])).toEqual([["Bank", 1000], ["4 buyers", 10_000]]);
    expect(t.bills.map((r) => [r.name, r.amount])).toEqual([["4 others", 2600], ["Pay 1", 9000]]);
    expect(sums(t)[0]).toBe(sums(t)[1]);
    expect(toThreads(short({ coming: [0, 1, 2].map((k) => buyer(k)) }), 1000, 0, words).sources).toHaveLength(4);
  });

  it("shows the amount to keep and an overdrawn bank as things to cover, never as money you have", () => {
    const t = toThreads(short({ coming: [buyer(0)], missing: 8000 + 2500 + 400 }), -400, 2500, words);
    expect(t.sources.map((r) => r.name)).toEqual(["Buyer 0"]);
    expect(t.bills.map((r) => r.name)).toEqual(["Overdrawn", "Keep", "Rent"]);
    expect(sums(t)[0]).toBe(sums(t)[1]);
    expect(toThreads(short({ missing: 9000 }), 0, 0, words).sources).toEqual([]);
  });

  it("offers at most five buyers", () => {
    const canHelp = [9, 8, 7, 6, 5, 4, 3].map((n, k) => ({ buyerCode: `H${k}`, buyerName: `H${k}`, amount: n * 100, bills: 1, oldestDue: "2026-12-01" }));
    expect(toThreads(short({ canHelp, missing: 9000 }), 0, 0, words).helpers.map((h) => h.id)).toEqual(["H0", "H1", "H2", "H3", "H4"]);
  });
});
