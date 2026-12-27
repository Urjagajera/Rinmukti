/**
 * M76: what being paid some days sooner would mean in rupees. A sum with the owner's own assumptions,
 * not a measurement: what really happened is on the cash cycle page (M55).
 */
export interface SoonerInput {
  /** Credit sales in a year, in paise. */
  sales: number;
  /** Days from bill to payment now, and how many fewer the owner wants to try out. */
  days: number;
  sooner: number;
  /** Yearly interest on the borrowing this money would replace, in percent. Null: there is no such loan. */
  rate: number | null;
  /** Paise a month for the product. Null: not given. */
  cost: number | null;
}
export interface SoonerResult {
  /** The owner's own money, in the bank earlier. It moves once; it is not income. */
  released: number;
  /** Interest saved in a year, only if that money replaces a loan. */
  interest: number | null;
  /** The product's cost in a year. */
  cost: number | null;
  /** Interest saved minus the cost. Null unless both are known. The released money is never part of it. */
  left: number | null;
}

const within = (n: number, max: number) => Number.isFinite(n) && n >= 0 && n <= max;

/** The first number that makes no sense, or the result. */
export function paidSooner(i: SoonerInput): SoonerResult | { wrong: keyof SoonerInput } {
  if (!Number.isSafeInteger(i.sales) || i.sales < 0) return { wrong: "sales" };
  if (!within(i.days, 730)) return { wrong: "days" };
  if (!within(i.sooner, i.days)) return { wrong: "sooner" };
  if (i.rate !== null && !within(i.rate, 100)) return { wrong: "rate" };
  if (i.cost !== null && (!Number.isSafeInteger(i.cost) || i.cost < 0)) return { wrong: "cost" };
  const released = Math.round((i.sales * i.sooner) / 365);
  const interest = i.rate === null ? null : Math.round((released * i.rate) / 100);
  const cost = i.cost === null ? null : i.cost * 12;
  return { released, interest, cost, left: interest === null || cost === null ? null : interest - cost };
}
