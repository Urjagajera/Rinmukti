import { describe, expect, it } from "vitest";
import { checkpoint, DEFAULT_SEED, example, generateSeller, snapshot, validateBills, type Bill } from "../src/trade";
import { tradeDataset } from "../src/tradeDataset";

const bill: Bill = { seller: "S", buyer: "S-B", invoice: "S-B-I", issued: "2025-01-01", due: "2025-01-20", amount: 1000, events: [] };
const pay = (on: string, allocation = 1000, payment = "p") =>
  ({ on, allocation, balance: 1000 - allocation, payment, action: "paid" as const });

describe("M92 synthetic trade credit", () => {
  it("reproduces every stream and keeps review evidence and outcomes separate", () => {
    function run(seed: number) {
      const files: Record<string,string[]> = {};
      const report = tradeDataset("smoke", seed, (name,row) => (files[name] ??= []).push(JSON.stringify(row)));
      return { files, report };
    }
    const { files, report } = run(DEFAULT_SEED);
    expect(run(DEFAULT_SEED)).toEqual({ files, report });
    expect(run(DEFAULT_SEED+1).report.totals).not.toEqual(report.totals);
    expect(files.sellers).toHaveLength(5);
    expect(files.buyers).toHaveLength(50);
    expect(files.invoices).toHaveLength(1000);
    expect(files.review).toHaveLength(25);
    expect(new Set(files.truth!.slice(0,10).map(row => JSON.parse(row).habit)).size).toBe(10);
    expect(files.features!.length + files.exclusions!.length).toBe(1000);
    expect(files.labels).toHaveLength(files.features!.length);
    expect(Object.values(report.splits).every(s => s.rows > 0 && s.late > 0 && s.rows > s.late)).toBe(true);
    expect(report.totals.allocated + report.totals.outstanding).toBe(report.totals.billed);
    for (const [i,line] of files.features!.entries()) {
      const { split, seller, buyer, invoice, features } = JSON.parse(line);
      expect(split === "unseen").toBe(seller === "SIM-S5");
      expect(JSON.parse(files.labels![i]!)).toMatchObject({ split, seller, buyer, invoice });
      expect(Object.keys(features)).toEqual(["amount","outstanding","termDays","partPayments","approvedPlan","prior",
        "exposure","overdue","broken","lastDelay","lateShare","relativeSize"]);
    }
  });

  it("does not use events on or after the checkpoint, including payments on older bills", () => {
    const previous = { ...bill, invoice: "S-B-O", issued: "2024-12-01", due: "2024-12-20" };
    const target = { ...bill, events: [pay("2025-01-12",300)] };
    const before = snapshot(target,[previous,target]);
    expect(before).toMatchObject({ outstanding: 700, prior: 0, exposure: 1000, overdue: 1, lastDelay: null });
    const changed = { ...previous, events: [pay(checkpoint(target))] };
    expect(snapshot({ ...target, events: [...target.events,pay("2025-01-25",700,"q")] },[changed])).toEqual(before);
    for (const { bills } of generateSeller(1,"smoke",DEFAULT_SEED).buyers) {
      for (const b of bills) {
        const day = checkpoint(b);
        const truncate = (x: Bill) => ({ ...x, events: x.events.filter(e => e.on < day) });
        expect(snapshot(b,bills)).toEqual(snapshot(truncate(b),bills.filter(x => x.issued < day).map(truncate)));
      }
    }
  });

  it("respects short terms, grace days, unknown outcomes and time boundaries", () => {
    expect(checkpoint({ ...bill, due: "2025-01-04" })).toBe("2025-01-02");
    const check = (overrides: Partial<Bill>) => example({ ...bill, ...overrides },[],false);
    expect(check({ events: [pay("2025-01-23")] })).toMatchObject({ late: false, delay: 3 });
    expect(check({ events: [pay("2025-01-24")] })).toMatchObject({ late: true, delay: 4 });
    expect(check({ events: [pay("2025-01-12")] }).excluded).toBe("alreadyPaid");
    expect(check({ due: "2025-06-28" }).excluded).toBe("crossesBoundary");
    expect(check({ due: "2026-06-30" }).excluded).toBe("undecided");
    expect(check({ events: [pay("2025-08-01")] })).toMatchObject({ split: "train", late: true, delay: null });
  });

  it("rejects mixed histories, duplicated payments and negative balances", () => {
    const other = { ...bill, seller: "OTHER" };
    expect(() => snapshot(bill,[other])).toThrow(/Mixed/);
    expect(() => validateBills([bill,other])).toThrow(/Mixed/);
    const paid = { ...bill, events: [pay("2025-01-11")] };
    expect(() => validateBills([paid,{ ...paid, invoice: "S-B-II" }])).toThrow(/duplicate payment/);
    expect(() => validateBills([{ ...bill, events: [pay("2025-01-11",1001)] }])).toThrow(/balance/);
  });
});
