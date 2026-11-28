/**
 * Synthetic overdue-loan portfolio for one semi-urban NBFC in Gujarat.
 * All people, phone numbers and emails are fictional:
 * - phones are "+910" + 9 digits, which is not a valid Indian mobile number (mobiles start 6-9),
 *   so a demo can never message a real person by accident;
 * - emails use the reserved example.com domain.
 * City coordinates are approximate city centres with a small random offset.
 */
import { INTAKE_COLUMNS } from "@rinmukti/core";

export type Row = Record<(typeof INTAKE_COLUMNS)[number], string>;

// Deterministic PRNG (mulberry32) so the same seed always produces the same portfolio.
export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!,
    chance: (p: number) => next() < p,
  };
}
type Rng = ReturnType<typeof rng>;

const BRANCHES = {
  AHM01: "Ahmedabad",
  SUR01: "Surat",
  VAD01: "Vadodara",
  RAJ01: "Rajkot",
} as const;

const CITIES = [
  { city: "Ahmedabad", lat: 23.0225, lng: 72.5714, pins: ["380001", "380009", "380015", "380051", "382481"], branch: "AHM01" },
  { city: "Gandhinagar", lat: 23.2156, lng: 72.6369, pins: ["382010", "382016"], branch: "AHM01" },
  { city: "Mehsana", lat: 23.588, lng: 72.3693, pins: ["384001", "384002"], branch: "AHM01" },
  { city: "Nadiad", lat: 22.6916, lng: 72.8634, pins: ["387001"], branch: "AHM01" },
  { city: "Palanpur", lat: 24.1725, lng: 72.438, pins: ["385001"], branch: "AHM01" },
  { city: "Surat", lat: 21.1702, lng: 72.8311, pins: ["395001", "395007", "395009", "394210"], branch: "SUR01" },
  { city: "Navsari", lat: 20.9467, lng: 72.952, pins: ["396445"], branch: "SUR01" },
  { city: "Vapi", lat: 20.3893, lng: 72.9106, pins: ["396191", "396195"], branch: "SUR01" },
  { city: "Bharuch", lat: 21.7051, lng: 72.9959, pins: ["392001"], branch: "SUR01" },
  { city: "Vadodara", lat: 22.3072, lng: 73.1812, pins: ["390001", "390007", "390020"], branch: "VAD01" },
  { city: "Anand", lat: 22.5645, lng: 72.9289, pins: ["388001"], branch: "VAD01" },
  { city: "Godhra", lat: 22.7788, lng: 73.6143, pins: ["389001"], branch: "VAD01" },
  { city: "Rajkot", lat: 22.3039, lng: 70.8022, pins: ["360001", "360005", "360007"], branch: "RAJ01" },
  { city: "Jamnagar", lat: 22.4707, lng: 70.0577, pins: ["361001", "361008"], branch: "RAJ01" },
  { city: "Morbi", lat: 22.8173, lng: 70.8377, pins: ["363641"], branch: "RAJ01" },
  { city: "Junagadh", lat: 21.5222, lng: 70.4579, pins: ["362001"], branch: "RAJ01" },
  { city: "Bhavnagar", lat: 21.7645, lng: 72.1519, pins: ["364001", "364002"], branch: "RAJ01" },
  { city: "Bhuj", lat: 23.242, lng: 69.6669, pins: ["370001"], branch: "RAJ01" },
] as const;

const NAMES = {
  gu: {
    first: ["Hiral", "Jignesh", "Bhavesh", "Kinjal", "Mehul", "Nirali", "Paresh", "Dhaval", "Hetal", "Ketan",
      "Rupal", "Chirag", "Komal", "Nilesh", "Payal", "Sanjay", "Jayesh", "Falguni", "Vipul", "Darshana"],
    last: ["Patel", "Shah", "Desai", "Mehta", "Parmar", "Chauhan", "Solanki", "Joshi", "Trivedi", "Rathod",
      "Makwana", "Vaghela", "Prajapati", "Thakor", "Bhatt", "Pandya", "Panchal", "Dave"],
  },
  hi: {
    first: ["Rakesh", "Sunita", "Amit", "Pooja", "Manoj", "Rekha", "Vikas", "Neha", "Ramesh", "Anita"],
    last: ["Sharma", "Yadav", "Gupta", "Singh", "Verma", "Mishra", "Tiwari", "Pandey"],
  },
  mr: {
    first: ["Sachin", "Snehal", "Ganesh", "Ashwini", "Prakash", "Vaishali"],
    last: ["Patil", "Jadhav", "Pawar", "Kulkarni", "Deshmukh", "Shinde"],
  },
  en: {
    first: ["Rohan", "Aditi", "Karan", "Sneha"],
    last: ["Fernandes", "D'Souza", "Kapoor", "Nair"],
  },
} as const;
type Lang = keyof typeof NAMES;

const STREETS = ["Station Road", "Gandhi Chowk", "Nehru Nagar", "Ring Road", "Market Yard", "Shastri Nagar",
  "Sardar Patel Marg", "Bus Stand Road", "Industrial Estate", "Old City"];

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function addMonths(iso: string, months: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}
const round2 = (n: number) => Math.round(n * 100) / 100;

function emi(principal: number, annualRate: number, months: number) {
  const r = annualRate / 12;
  return round2((principal * r * (1 + r) ** months) / ((1 + r) ** months - 1));
}
function outstandingAfter(principal: number, annualRate: number, months: number, paid: number) {
  const r = annualRate / 12;
  const e = emi(principal, annualRate, months);
  return Math.max(0, round2(principal * (1 + r) ** paid - (e * ((1 + r) ** paid - 1)) / r));
}

/** DPD mix: about 45% SMA-0, 25% SMA-1, 15% SMA-2, 15% NPA. */
function drawDpd(g: Rng): number {
  const p = g.next();
  if (p < 0.45) return g.int(1, 30);
  if (p < 0.7) return g.int(31, 60);
  if (p < 0.85) return g.int(61, 90);
  return g.int(91, 400);
}

interface LoanTerms {
  product: "TWO_WHEELER" | "MSME";
  sanctioned: number;
  rate: number;
  tenure: number;
  disbursedOn: string;
}

function accountRow(index: number, g: Rng, asOf: string, dpd: number, terms: LoanTerms, person: PersonInfo): Row {
  const e = emi(terms.sanctioned, terms.rate, terms.tenure);
  // DPD counts from the oldest unpaid instalment, so 1-30 days = 1 EMI missed, 31-60 = 2, and so on.
  const missed = Math.floor((dpd - 1) / 30) + 1;
  const elapsed = Math.max(missed, monthsBetween(terms.disbursedOn, asOf));
  const paid = Math.max(0, elapsed - missed);
  const penal = round2(missed * e * 0.02);
  const lastPayment = paid > 0 ? addDays(asOf, -dpd - g.int(0, 5)) : "";
  return {
    account_number: `LN${String(100000 + index).padStart(8, "0")}`,
    customer_id: person.customerId,
    borrower_name: person.name,
    phone: person.phone,
    email: person.email,
    preferred_language: person.lang,
    address: person.address,
    pincode: person.pincode,
    city: person.city,
    state: "Gujarat",
    latitude: person.lat.toFixed(5),
    longitude: person.lng.toFixed(5),
    product: terms.product,
    branch_code: person.branch,
    sanctioned_amount: terms.sanctioned.toFixed(2),
    emi_amount: e.toFixed(2),
    tenure_months: String(terms.tenure),
    disbursed_on: terms.disbursedOn,
    outstanding_principal: outstandingAfter(terms.sanctioned, terms.rate, terms.tenure, paid).toFixed(2),
    overdue_amount: round2(missed * e + penal).toFixed(2),
    missed_emis: String(missed),
    dpd: String(dpd),
    last_payment_date: lastPayment && lastPayment > terms.disbursedOn ? lastPayment : "",
    last_payment_amount: lastPayment && lastPayment > terms.disbursedOn ? e.toFixed(2) : "",
    as_of_date: asOf,
  };
}

function monthsBetween(from: string, to: string) {
  const a = new Date(`${from}T00:00:00Z`);
  const b = new Date(`${to}T00:00:00Z`);
  return (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
}

interface PersonInfo {
  customerId: string; name: string; phone: string; email: string; lang: Lang; address: string;
  pincode: string; city: string; lat: number; lng: number; branch: string;
}

function person(index: number, g: Rng): PersonInfo {
  const p = g.next();
  const lang: Lang = p < 0.7 ? "gu" : p < 0.9 ? "hi" : p < 0.95 ? "mr" : "en";
  const first = g.pick(NAMES[lang].first);
  const last = g.pick(NAMES[lang].last);
  const c = g.pick(CITIES);
  const phone = `+910${String(g.int(0, 999_999_999)).padStart(9, "0")}`;
  const email = g.chance(0.6)
    ? `${first}.${last}${index}`.toLowerCase().replace(/[^a-z0-9.]/g, "") + "@example.com"
    : "";
  return {
    customerId: `CUST${String(500000 + index).padStart(7, "0")}`,
    name: `${first} ${last}`,
    phone,
    email,
    lang,
    address: `${g.int(1, 250)}, ${g.pick(STREETS)}, ${c.city}`,
    pincode: g.pick(c.pins),
    city: c.city,
    lat: c.lat + (g.next() - 0.5) * 0.06,
    lng: c.lng + (g.next() - 0.5) * 0.06,
    branch: c.branch,
  };
}

function terms(g: Rng, asOf: string, dpd: number): LoanTerms {
  const twoWheeler = g.chance(0.65);
  const tenure = twoWheeler ? g.pick([12, 18, 24, 36]) : g.pick([24, 36, 48, 60]);
  const sanctioned = twoWheeler ? g.int(60, 140) * 1000 : g.int(20, 150) * 10000;
  const minAgeMonths = Math.ceil(dpd / 30) + 2;
  const ageMonths = g.int(Math.min(minAgeMonths, tenure - 1), Math.max(minAgeMonths, tenure - 1));
  return {
    product: twoWheeler ? "TWO_WHEELER" : "MSME",
    sanctioned,
    rate: twoWheeler ? 0.14 : 0.18,
    tenure,
    disbursedOn: addMonths(asOf, -ageMonths),
  };
}

export interface Portfolio {
  snapshot: Row[];
  nextSnapshot: Row[];
  dirty: Row[];
}

/**
 * Builds three files for demos and tests:
 * - snapshot:     the overdue book on asOf
 * - nextSnapshot: the same book 7 days later (some accounts cured and dropped, the rest
 *                 7 days older, plus a few newly overdue accounts)
 * - dirty:        snapshot rows plus realistic mistakes (repeated accounts in other formats,
 *                 bad pin codes, zero DPD, missing names, impossible dates)
 */
export function generatePortfolio(count: number, seed: number, asOf: string): Portfolio {
  const g = rng(seed);
  const people: PersonInfo[] = [];
  const loanTerms: LoanTerms[] = [];
  const dpds: number[] = [];
  const snapshot: Row[] = [];

  for (let i = 0; i < count; i++) {
    const dpd = drawDpd(g);
    const p = person(i, g);
    const t = terms(g, asOf, dpd);
    people.push(p);
    loanTerms.push(t);
    dpds.push(dpd);
    snapshot.push(accountRow(i, g, asOf, dpd, t, p));
  }

  const nextAsOf = addDays(asOf, 7);
  const nextSnapshot: Row[] = [];
  for (let i = 0; i < count; i++) {
    if (g.chance(0.12)) continue; // cured: no longer overdue, so not in the lender's overdue export
    nextSnapshot.push(accountRow(i, g, nextAsOf, dpds[i]! + 7, loanTerms[i]!, people[i]!));
  }
  const fresh = Math.max(1, Math.round(count * 0.05));
  for (let j = 0; j < fresh; j++) {
    const i = count + j;
    const dpd = g.int(1, 7);
    nextSnapshot.push(accountRow(i, g, nextAsOf, dpd, terms(g, nextAsOf, dpd), person(i, g)));
  }

  const dirty = snapshot.map((r) => ({ ...r }));
  const bad = Math.max(5, Math.round(count * 0.02));
  for (let k = 0; k < bad; k++) {
    const src = g.pick(snapshot);
    const kind = k % 5;
    if (kind === 0) {
      // Same account exported again with spaces and lowercase.
      dirty.push({ ...src, account_number: src.account_number.toLowerCase().replace(/^(ln)(\d{4})/, "$1 $2 ") });
    } else if (kind === 1) {
      dirty.push({ ...src, account_number: `LN9${String(k).padStart(7, "0")}`, pincode: src.pincode.slice(0, 5) });
    } else if (kind === 2) {
      dirty.push({ ...src, account_number: `LN8${String(k).padStart(7, "0")}`, dpd: "0" });
    } else if (kind === 3) {
      dirty.push({ ...src, account_number: `LN7${String(k).padStart(7, "0")}`, borrower_name: "" });
    } else {
      dirty.push({ ...src, account_number: `LN6${String(k).padStart(7, "0")}`, disbursed_on: "2027-13-01" });
    }
  }

  return { snapshot, nextSnapshot, dirty };
}

export function toCsv(rows: Row[]): string {
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return [INTAKE_COLUMNS.join(","), ...rows.map((r) => INTAKE_COLUMNS.map((c) => esc(r[c])).join(","))].join("\n") + "\n";
}

export { BRANCHES };
