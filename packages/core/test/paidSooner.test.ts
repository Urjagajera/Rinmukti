import { describe, expect, it } from "vitest";
import { paidSooner, type SoonerInput } from "../src";

const crore = 1_00_00_000 * 100;
const at = (i: Partial<SoonerInput> = {}) => paidSooner({ sales: crore, days: 55, sooner: 10, rate: null, cost: null, ...i });
const rupees = (r: ReturnType<typeof at>) => ("wrong" in r ? r : Math.round(r.released / 100));

describe("M76: what being paid sooner is worth", () => {
  it("₹1 crore a year and 10 days sooner is ₹2,73,973, once", () => {
    expect(rupees(at())).toBe(2_73_973);
    expect(at()).toEqual({ released: 2_73_97_260, interest: null, cost: null, left: null }); // no loan, no interest
  });

  it("keeps interest, cost and released money apart", () => {
    expect(at({ rate: 12, cost: 1000_00 })).toEqual({ released: 2_73_97_260, interest: 32_87_671, cost: 12_000_00, left: 20_87_671 });
    expect(at({ rate: 12, cost: 0 })).toMatchObject({ cost: 0, left: 32_87_671 });
    expect(at({ rate: 1, cost: 1000_00 })).toMatchObject({ left: 2_73_973 - 12_000_00 }); // it can cost more than it saves
    expect(at({ cost: 1000_00 })).toMatchObject({ interest: null, cost: 12_000_00, left: null });
    expect(at({ rate: 0 })).toMatchObject({ interest: 0 });
  });

  it("M110's example: ₹3.65 crore and 10 days is ₹10 lakh once, ₹1.4 lakh interest a year at 14%, before the product's cost", () => {
    const example = { sales: 3_65_00_000_00, sooner: 10 };
    expect(at({ ...example, rate: 14 })).toEqual({ released: 10_00_000_00, interest: 1_40_000_00, cost: null, left: null });
    expect(at({ ...example, rate: null })).toMatchObject({ released: 10_00_000_00, interest: null }); // no rate, no saving claimed
    expect(at({ ...example, sooner: 0, rate: 14, cost: 999_00 })).toEqual({ released: 0, interest: 0, cost: 11_988_00, left: -11_988_00 }); // a year's fee is still owed
  });

  it("nothing sold or no days gained releases nothing", () => {
    expect(at({ sales: 0, rate: 12 })).toMatchObject({ released: 0, interest: 0 });
    expect(at({ sooner: 0 })).toMatchObject({ released: 0 });
    expect(at({ sooner: 55 })).toMatchObject({ released: Math.round((crore * 55) / 365) }); // all of them is allowed
  });

  it("names the number that makes no sense", () => {
    expect(at({ sales: -1 })).toEqual({ wrong: "sales" });
    expect(at({ sales: NaN })).toEqual({ wrong: "sales" });
    expect(at({ days: -5 })).toEqual({ wrong: "days" });
    expect(at({ sooner: -1 })).toEqual({ wrong: "sooner" });
    expect(at({ sooner: 56 })).toEqual({ wrong: "sooner" });
    expect(at({ rate: 101 })).toEqual({ wrong: "rate" });
    expect(at({ cost: -1 })).toEqual({ wrong: "cost" });
  });

  it("stays exact to the paisa for large amounts", () => {
    // ₹10,000 crore a year, 30 days sooner.
    expect(at({ sales: 10_000 * crore, days: 60, sooner: 30 })).toMatchObject({ released: 821_91_78_08_219 });
    expect(Number((10_000n * BigInt(crore) * 30n * 2n + 365n) / 730n)).toBe(821_91_78_08_219);
  });
});
