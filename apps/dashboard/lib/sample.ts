/**
 * The made-up business on the public pages. It lives only in the visitor's browser: no account, no request, no
 * database. The forecast and the message come from the same code as a real business.
 */
import { forecastCash, type CashForecast, type OpenBill } from "../../../packages/core/src/cashForecast";

export const SAMPLE_SELLER = "Sample Traders";

const plusDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Late buyers who could be asked. `late` is in days. */
export const SAMPLE_BUYERS = [
  { id: "navkar", name: "Navkar Exports", bill: "INV-0236", amount: 277_340, late: 24 },
  { id: "shree", name: "Shree Stores", bill: "INV-0220", amount: 227_920, late: 24 },
  { id: "om", name: "Om Supplies", bill: "INV-0231", amount: 96_400, late: 9 },
];
/** Buyers who will pay in time. `before` is in days before the supplier has to be paid. */
const ON_TIME = [
  { id: "krishna", name: "Krishna Traders", amount: 191_640, before: 4 }, { id: "asha", name: "Asha Traders", amount: 39_520, before: 4 },
  { id: "laxmi", name: "Laxmi Traders", amount: 179_270, before: 3 }, { id: "riddhi", name: "Riddhi Mart", amount: 229_220, before: 1 },
];
const BANK = 1_100_000, WAGES = 120_000, SUPPLIER = 1_800_000;
/** For the water in the picture. */
export const SAMPLE_NUMBERS = [...SAMPLE_BUYERS, ...ON_TIME].map((b) => b.amount).concat(WAGES, SUPPLIER);

export const sampleDueOn = (today: string, id: string) => plusDays(today, -SAMPLE_BUYERS.find((b) => b.id === id)!.late);

/** The real forecast on made-up books. The short day is the first Saturday at least four days away, so it never looks old. */
export function sampleForecast(today: string, paid: string[], names = { wages: "Wages", supplier: "Main supplier" }): CashForecast {
  let short = plusDays(today, 4);
  while (new Date(`${short}T00:00:00Z`).getUTCDay() !== 6) short = plusDays(short, 1);
  const bill = (b: { id: string; name: string; amount: number }, dueDate: string, expectedOn: string | null, invoiceId: number): OpenBill =>
    ({ invoiceId, buyerCode: b.id, buyerName: b.name, owed: b.amount, dueDate, expectedOn, band: "LOW", promised: false, disputed: false });
  const pay = (id: number, name: string, amount: number, firstDue: string) => ({ id, name, amount, firstDue, repeats: "once" as const, paidThrough: null });
  return forecastCash({
    today, keepAtLeast: 0, weeksAhead: 6,
    startBalance: BANK + SAMPLE_BUYERS.filter((b) => paid.includes(b.id)).reduce((n, b) => n + b.amount, 0),
    outgoings: [pay(1, names.wages, WAGES, plusDays(short, -2)), pay(2, names.supplier, SUPPLIER, short)],
    bills: [
      ...ON_TIME.map((b, i) => { const on = plusDays(short, -b.before); return bill(b, on, on, i); }),
      ...SAMPLE_BUYERS.filter((b) => !paid.includes(b.id)).map((b, i) => bill(b, plusDays(today, -b.late), null, 10 + i)),
    ],
  });
}

/** look: choose who to ask. phone: the buyer has the message. unconfirmed: they paid, and the payment company has not said so yet. */
export interface SampleState { who: string | null; stage: "look" | "phone" | "unconfirmed"; paid: string[] }
export type SampleAction = { do: "pick"; who: string } | { do: "send" } | { do: "pay" } | { do: "confirm" } | { do: "back" } | { do: "reset" };
export const SAMPLE_START: SampleState = { who: null, stage: "look", paid: [] };

/** Like the real product: nobody pays before they are asked, and a payment counts only once it is confirmed. */
export function sampleStep(s: SampleState, a: SampleAction): SampleState {
  if (a.do === "reset") return SAMPLE_START;
  if (a.do === "back") return { ...s, who: null, stage: "look" };
  if (a.do === "pick") return s.stage === "look" ? { ...s, who: s.who === a.who ? null : a.who } : s;
  if (a.do === "send") return s.who && s.stage === "look" ? { ...s, stage: "phone" } : s;
  if (a.do === "pay") return s.stage === "phone" ? { ...s, stage: "unconfirmed" } : s;
  return s.stage === "unconfirmed" ? { who: null, stage: "look", paid: [...s.paid, s.who!] } : s;
}
