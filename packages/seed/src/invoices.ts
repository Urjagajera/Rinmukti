/**
 * Synthetic sales register for one fictional MSME: a Surat textile maker selling to garment
 * businesses. Every buyer has a payment habit (persona) so the late-payment score has something
 * real to find. All businesses, people and numbers are fictional:
 * - phones are "+910" + 9 digits (not a valid Indian mobile), emails use example.com;
 * - buyer GSTINs are left blank and the seller's Udyam number is a deliberately invalid "UDYAM-DEMO-..."
 *   so nothing can match a real registration.
 */
import { INVOICE_COLUMNS } from "@rinmukti/core";
import { rng } from "./portfolio";

export type InvoiceCsvRow = Record<(typeof INVOICE_COLUMNS)[number], string>;

export interface DemoSeller {
  code: string;
  legalName: string;
  udyamNumber: string;
  enterpriseSize: "MICRO" | "SMALL" | "MEDIUM";
  isTrader: boolean;
  city: string;
  state: string;
}

export const DEMO_SELLER: DemoSeller = {
  code: "TAPI",
  legalName: "Tapi Demo Weaves (fictional)",
  udyamNumber: "UDYAM-DEMO-0000001",
  enterpriseSize: "SMALL",
  isTrader: false,
  city: "Surat",
  state: "Gujarat",
};

export type Persona = "PUNCTUAL" | "SLIGHTLY_LATE" | "CHRONIC" | "WORSENING" | "NEW";

export interface DemoBuyer {
  code: string;
  name: string;
  persona: Persona;
  termsDays: number; // agreed credit period; 0 = no written agreement
  baseAmount: number;
}

export interface InvoiceDataset {
  seller: DemoSeller;
  buyers: DemoBuyer[];
  rows: InvoiceCsvRow[];
  /** rows plus repeats in other formats and invalid rows, for intake demos */
  dirty: InvoiceCsvRow[];
}

const PREFIX = ["Shree", "Om", "Jay", "Krishna", "Ambica", "Maruti", "Navkar", "Laxmi", "Sai", "Ganesh", "Riddhi", "Siddhi"];
const SUFFIX = ["Garments", "Fashion", "Creations", "Sarees", "Apparels", "Exports", "Dresses", "Kurtis"];
const CITIES: Array<{ city: string; lang: "gu" | "hi" | "mr" | "en" }> = [
  { city: "Surat", lang: "gu" },
  { city: "Ahmedabad", lang: "gu" },
  { city: "Rajkot", lang: "gu" },
  { city: "Mumbai", lang: "mr" },
  { city: "Jaipur", lang: "hi" },
  { city: "Delhi", lang: "hi" },
  { city: "Kolkata", lang: "en" },
];
const CONTACTS = ["Mehul", "Ketan", "Nirav", "Pooja", "Rakesh", "Sunita", "Imran", "Farida", "Vikram", "Asha", "Deepak", "Hetal"];

const DAY = 86_400_000;
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const fy = (iso: string) => {
  const [y, m] = iso.split("-").map(Number) as [number, number];
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
};

const PERSONAS: Array<[Persona, number]> = [
  ["PUNCTUAL", 0.4],
  ["SLIGHTLY_LATE", 0.25],
  ["CHRONIC", 0.15],
  ["WORSENING", 0.1],
  ["NEW", 0.1],
];

export function generateInvoices(buyerCount: number, seed: number, asOf: string): InvoiceDataset {
  const r = rng(seed);
  const buyers: DemoBuyer[] = [];
  const rows: InvoiceCsvRow[] = [];
  let seq = 0;

  const usedNames = new Set<string>();
  for (let b = 0; b < buyerCount; b++) {
    // Persona by share, deterministic: spread evenly over the buyer list.
    let acc = 0;
    const pos = (b + 0.5) / buyerCount;
    const persona = PERSONAS.find(([, share]) => (acc += share) >= pos)?.[0] ?? "PUNCTUAL";

    let name = "";
    do name = `${r.pick(PREFIX)} ${r.pick(SUFFIX)}`; while (usedNames.has(name) && usedNames.size < PREFIX.length * SUFFIX.length);
    usedNames.add(name);
    const place = r.pick(CITIES);
    const buyer: DemoBuyer = {
      code: `B${String(b + 1).padStart(3, "0")}`,
      name,
      persona,
      termsDays: r.chance(0.15) ? 0 : r.chance(0.2) ? 60 : 30,
      baseAmount: r.int(4, 60) * 5000,
    };
    buyers.push(buyer);

    // New buyers started trading in the last 6 weeks; the rest 6 months ago.
    let date = addDays(asOf, persona === "NEW" ? -r.int(20, 40) : -r.int(175, 185));
    const invoiceDates: string[] = [];
    while (date <= asOf) {
      invoiceDates.push(date);
      date = addDays(date, r.int(14, 35));
    }

    invoiceDates.forEach((invDate, idx) => {
      const progress = invoiceDates.length > 1 ? idx / (invoiceDates.length - 1) : 1;
      const daysLate = {
        PUNCTUAL: r.int(-4, 2),
        SLIGHTLY_LATE: r.int(2, 12),
        CHRONIC: r.int(18, 45),
        WORSENING: Math.round(r.int(-2, 3) + progress * r.int(20, 35)),
        NEW: r.int(-2, 20),
      }[persona];
      const terms = buyer.termsDays || 15; // no agreement: due in 15 days (MSMED s.15)
      const due = addDays(invDate, terms);
      const payDate = addDays(due, daysLate);
      // The last invoice of a few buyers is unusually large.
      const big = idx === invoiceDates.length - 1 && r.chance(0.12);
      const amount = Math.round((buyer.baseAmount * (0.6 + r.next() * 0.8) * (big ? 2.8 : 1)) / 10) * 10;
      const paid = payDate <= asOf;
      const part = !paid && due < asOf && r.chance(0.15);
      seq++;
      rows.push({
        invoice_number: `TDW/${fy(invDate)}/${String(seq).padStart(4, "0")}`,
        buyer_code: buyer.code,
        buyer_name: buyer.name,
        buyer_gstin: "",
        buyer_contact: r.pick(CONTACTS),
        buyer_phone: `+910${String(r.int(0, 999_999_999)).padStart(9, "0")}`.slice(0, 13),
        buyer_email: `accounts.${buyer.code.toLowerCase()}@example.com`,
        buyer_language: place.lang,
        buyer_city: place.city,
        invoice_date: invDate,
        acceptance_date: addDays(invDate, r.int(0, 3)),
        agreed_due_date: buyer.termsDays ? due : "",
        due_date: due,
        amount: amount.toFixed(2),
        amount_paid: paid ? amount.toFixed(2) : part ? (Math.round(amount * 0.4 / 10) * 10).toFixed(2) : "0",
        paid_on: paid ? payDate : "",
        disputed: paid && persona === "CHRONIC" && r.chance(0.2) ? "yes" : "",
      });
    });
  }

  // One phone per buyer (the generator draws per row; keep the first).
  const phone = new Map<string, string>();
  for (const row of rows) {
    if (!phone.has(row.buyer_code)) phone.set(row.buyer_code, row.buyer_phone);
    row.buyer_phone = phone.get(row.buyer_code)!;
  }

  const dirty = [...rows];
  const sample = rows.slice(0, 3);
  dirty.push({ ...sample[0]!, invoice_number: sample[0]!.invoice_number.toLowerCase().replace(/\//g, " ") }); // repeat, other format
  dirty.push({ ...sample[1]!, invoice_number: "TDW/BAD/0001", buyer_phone: "98765" }); // invalid phone
  dirty.push({ ...sample[2]!, invoice_number: "TDW/BAD/0002", due_date: addDays(sample[2]!.invoice_date, -5) }); // due before invoice

  return { seller: DEMO_SELLER, buyers, rows, dirty };
}

export function invoicesToCsv(rows: InvoiceCsvRow[]): string {
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return [INVOICE_COLUMNS.join(","), ...rows.map((row) => INVOICE_COLUMNS.map((c) => esc(row[c])).join(","))].join("\n") + "\n";
}
