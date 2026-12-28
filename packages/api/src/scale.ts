/**
 * M69: how long does an owner with years of bills wait? Fills an empty database with one large made-up business and one
 * small one, times what an owner does, and checks that every figure is still right. See docs/scale-report.md.
 */
import { createHash, randomBytes } from "node:crypto";
import { addDays } from "@rinmukti/core";
import {
  addOutgoing, dispatchReminders, ingestInvoiceCsv, memoryOutbox, mockGateway, planInvoiceReminders, recordPayment, saveCashBalance, scoreOpenInvoices,
  setBuyerContactPreference, setOwnerPin, upsertSeller, type Db,
} from "@rinmukti/db";
import { bookTotals, DEMO_SELLER, generateInvoices, invoicesToCsv, largeRegister, type InvoiceCsvRow, type Shape } from "@rinmukti/seed";
import { createApp } from "./app";

const TODAY = "2026-12-17"; // a Thursday, inside the hours reminders may go out
const NOW = new Date(`${TODAY}T11:00:00+05:30`);
const BASE = "https://demo.example.com";
/** The largest file an owner can send (MAX_UPLOAD_MB). A larger register arrives as several files. */
const FILE_BYTES = 4 * 2 ** 20;

export interface Timing {
  what: string;
  runs: number;
  /** Milliseconds: the middle run, and the time 95 of 100 runs stay within. */
  median: number;
  p95: number;
  /** Database calls in one run. With a database elsewhere, each one also takes a trip there and back. */
  calls: number;
  dbShare: number;
  kb?: number;
}

/** Today asks for these at the same time (apps/dashboard: the page and the frame around it). */
const TODAY_SCREEN = ["overview", "overview", "receivables?band=HIGH", "settings", "cash", "tasks", "notices", "me"];
const SCREENS: Array<[string, string[]]> = [
  ["Today", TODAY_SCREEN], ["Bills to collect", ["receivables"]], ["Buyers", ["buyers"]], ["Cash", ["cash"]], ["Cash cycle", ["cash-cycle"]],
  ["Buyer credit", ["credit"]], ["Payments", ["payments"]], ["Prediction check", ["prediction"]],
];

function files(rows: InvoiceCsvRow[]) {
  const per = Math.max(1, Math.floor(rows.length / Math.ceil((invoicesToCsv(rows).length * 1.05) / FILE_BYTES)));
  return Array.from({ length: Math.ceil(rows.length / per) }, (_, i) => rows.slice(i * per, (i + 1) * per));
}

export async function measureScale(target: Db, { bills, shape, samples, log = () => {} }: { bills: number; shape: Shape; samples: number; log?: (line: string) => void }) {
  const seen = { calls: 0, ms: 0 };
  const watch = (x: Db): Db => ({
    ...x,
    query: async (sql, params) => {
      const t = performance.now();
      try { return await x.query(sql, params as unknown[]) as never; } finally { seen.calls++; seen.ms += performance.now() - t; }
    },
    transaction: (fn) => x.transaction((tx) => fn(watch(tx))),
  });
  const db = watch(target);
  const timings: Timing[] = [];
  const time = async (what: string, runs: number, fn: () => Promise<unknown>) => {
    const took: number[] = [];
    seen.calls = seen.ms = 0;
    let last: unknown;
    for (let i = 0; i < runs; i++) {
      const t = performance.now();
      last = await fn();
      took.push(performance.now() - t);
    }
    const total = took.reduce((a, b) => a + b, 0);
    took.sort((a, b) => a - b);
    const line: Timing = { what, runs, median: took[runs >> 1]!, p95: took[Math.ceil(runs * 0.95) - 1]!, calls: Math.round(seen.calls / runs), dbShare: Math.min(1, seen.ms / total) };
    if (typeof last === "number") line.kb = Math.round(last / 1024);
    timings.push(line);
    log(`${what.padEnd(34)} ${Math.round(line.median).toString().padStart(7)} ms   p95 ${Math.round(line.p95).toString().padStart(7)} ms   ${String(line.calls).padStart(6)} calls${line.kb ? `   ${line.kb} KB` : ""}`);
    return last;
  };
  const checks: Array<{ what: string; ok: boolean }> = [];
  const check = (what: string, ok: boolean) => { checks.push({ what, ok }); log(`${ok ? "ok  " : "FAIL"} ${what}`); };

  const rows = largeRegister(bills, shape, TODAY);
  const books = bookTotals(rows, TODAY);
  const small = generateInvoices(8, 3, TODAY).rows;
  const seller = await upsertSeller(db, DEMO_SELLER);
  const other = await upsertSeller(db, { ...DEMO_SELLER, code: "SMALL", udyamNumber: "UDYAM-DEMO-0000009" });
  await setOwnerPin(db, seller, "2468");
  await setOwnerPin(db, other, "1357");
  await ingestInvoiceCsv(db, other, "small.csv", invoicesToCsv(small), TODAY);

  const parts = files(rows);
  for (const [i, part] of parts.entries()) {
    await time(`Import file ${i + 1} of ${parts.length} (${part.length} bills)`, 1, () => ingestInvoiceCsv(db, seller, `part${i}.csv`, invoicesToCsv(part), TODAY));
  }
  await time(`Score and plan ${books.open} open bills`, 3, () => db.transaction((tx) => scoreOpenInvoices(tx, seller, TODAY)));
  await time("  of which planning reminders", 3, () => db.transaction((tx) => planInvoiceReminders(tx, seller)));
  await saveCashBalance(db, seller, 100_000, TODAY, "scale", NOW);
  await addOutgoing(db, seller, { name: "Wages", amount: Math.ceil(books.outstanding / 4) + 100_000, firstDue: addDays(TODAY, 9), repeats: "once" }, TODAY, "scale", NOW);

  const gateway = mockGateway({ publicBaseUrl: BASE });
  const app = createApp({ db, env: {}, authSecret: randomBytes(32), gateway, publicBaseUrl: BASE, now: () => NOW });
  const signIn = async (code: string, pin: string) => {
    const r = await app.request("/api/owner/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, pin }) });
    return ((await r.json()) as { token: string }).token;
  };
  const tokens = { big: await signIn(DEMO_SELLER.code, "2468"), small: await signIn("SMALL", "1357") };
  const get = async (path: string, token = tokens.big) => {
    const r = await app.request(`/api/owner/${path}`, { headers: { authorization: `Bearer ${token}` } });
    if (!r.ok) throw new Error(`${path} answered ${r.status}`);
    return r;
  };
  const load = async (paths: string[]) => (await Promise.all(paths.map(async (p) => (await (await get(p)).arrayBuffer()).byteLength))).reduce((a, b) => a + b, 0);
  type Summary = { summary: { openInvoices: number; outstanding: number; overdue: number } };
  const totals = async (token?: string) => ((await (await get("overview", token)).json()) as Summary).summary;

  const shown = await totals();
  check(`the owner sees the ${books.open} open bills and the exact amount in the books`,
    shown.openInvoices === books.open && Math.abs(shown.outstanding - books.outstanding) < 0.01 && Math.abs(shown.overdue - books.overdue) < 0.01);
  const theirs = JSON.stringify(await totals(tokens.small));
  // The order in which the owner is told to act, to compare one version of the code with another.
  const list = (await target.query(
    `select i.invoice_number, i.late_score::text, i.late_band, i.expected_pay_date::text, (select string_agg(r.tone || r.planned_for || r.status, ',' order by r.tone, r.offset_days)
       from invoice_reminders r where r.invoice_id = i.id) as plan from invoices i where i.seller_id = $1 and i.late_band is not null
      order by i.late_score desc, i.due_date, i.invoice_number`, [seller])).rows;
  const fingerprint = createHash("sha256").update(JSON.stringify(list)).digest("hex").slice(0, 12);

  for (const [name, paths] of SCREENS) {
    await load(paths); // not counted: the first visit also warms the database
    // The prediction check is opened now and then; the others are what an owner waits for every day.
    await time(name, name === "Prediction check" ? Math.min(3, samples) : samples, () => load(paths));
  }
  const buyer = (await target.query<{ code: string; name: string }>(
    "select b.buyer_code as code, b.name from buyers b join invoices i on i.buyer_id = b.id where b.seller_id = $1 group by b.id order by count(*) desc, b.id limit 1", [seller])).rows[0]!;
  await time("Find a buyer by name", samples, () => load([`search?q=${encodeURIComponent(buyer.name)}`]));
  await time("Open that buyer", samples, () => load([`buyers/${buyer.code}`]));

  // The scheduled run twice at once, while a payment is recorded and one buyer has asked not to be contacted.
  const due = (await target.query<{ id: number; paise: number; buyer: number; code: string }>(
    `select distinct on (b.id) i.id::int, round((i.amount - i.amount_paid) * 100)::int as paise, b.id::int as buyer, b.buyer_code as code
       from invoice_reminders r join invoices i on i.id = r.invoice_id join buyers b on b.id = i.buyer_id
      where i.seller_id = $1 and r.status = 'planned' and r.tone <> 'ESCALATE' and r.planned_for <= $2 order by b.id, i.id limit 2`, [seller, TODAY])).rows;
  const [paid, silent] = due;
  if (!paid || !silent) throw new Error("No reminders are due");
  await setBuyerContactPreference(db, seller, silent.code, { optedOut: true }, "scale", NOW);
  await recordPayment(db, gateway, seller, paid.id, { method: "cash", paise: paid.paise, paidOn: TODAY, separate: true }, "scale-1", TODAY, "scale", NOW);
  const outbox = memoryOutbox();
  const send = () => dispatchReminders(db, seller, NOW, outbox, { baseUrl: BASE });
  await time("Daily reminders, started twice", 1, () => Promise.all([send(), send()]));
  await time("Daily reminders, nothing left", 1, send);
  const sent = (await target.query<{ buyer: number; bills: Array<number | string> }>("select buyer_id::int as buyer, invoice_ids as bills from reminder_messages where seller_id = $1", [seller])).rows;
  check(`${sent.length} buyers got one message each, however often the run started`, sent.length > 0 && new Set(sent.map((m) => m.buyer)).size === sent.length && outbox.sent.length === sent.length);
  check("the buyer who asked not to be contacted got none", !sent.some((m) => m.buyer === silent.buyer));
  check("the bill paid this morning was not chased", !sent.some((m) => m.bills.map(Number).includes(paid.id)));
  const after = await totals();
  check("only that payment changed what is owed", after.openInvoices === books.open - 1 && Math.abs(after.outstanding - (books.outstanding - paid.paise / 100)) < 0.01);
  check("the other business is untouched", JSON.stringify(await totals(tokens.small)) === theirs);
  return { shape, ...books, timings, checks, fingerprint };
}
