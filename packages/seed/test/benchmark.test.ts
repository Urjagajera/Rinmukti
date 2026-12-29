import { expect, it } from "vitest";
import { benchmarkRows } from "../src/benchmark";
import { DEFAULT_SEED, generateSeller, type Bill } from "../src/trade";

it("prepares matched checkpoint rows without fitting a model", () => {
  const rows = generateSeller(1, "smoke", DEFAULT_SEED).buyers.flatMap(b => [...benchmarkRows(b.bills, false)]);
  expect(rows.length).toBeGreaterThan(100);
  for (const row of rows) {
    expect(row.m81 === null).toBe(!row.features.prior);
    expect(row.last === null).toBe(!row.features.prior);
    expect(row.rules.score).toBeGreaterThanOrEqual(0);
    expect(row).not.toHaveProperty("habit");
  }
});

it("excludes future evidence and caps settlement dates at the training boundary", () => {
  const bill: Bill = { seller: "S", buyer: "S-B", invoice: "S-B-1", issued: "2025-05-01", due: "2025-06-10", amount: 10000, events: [] };
  const past = { ...bill, invoice: "S-B-0", due: "2025-05-20" };
  const paid = (on: string) => ({ on, action: "paid" as const, allocation: 10000, balance: 0, payment: "p" });
  const first = [...benchmarkRows([past,bill],false)][1]!;
  const same = [...benchmarkRows([{ ...past, events: [paid(first.day)] },
    { ...bill, events: [{ ...paid("2025-07-01"), payment: "q" }] }],false)][1]!;
  expect(same).toEqual(first);
  expect(first).toMatchObject({ day: "2025-06-03", split: "train", delay: null, late: true, m81: null });
  expect(() => [...benchmarkRows([past,{ ...bill, seller: "X" }],true)]).toThrow(/Mixed/);
});
