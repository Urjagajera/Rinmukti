import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { creditProfile, describeDelivery, describeEvent, localize, MESSAGES, scoreLatePayment, type Lang } from "../src";

const LANGUAGES: Lang[] = ["hi", "gu"];
const SCRIPT = { hi: /[\u0900-\u097F]/, gu: /[\u0A80-\u0AFF]/ } as Record<Lang, RegExp>;
/** No English sentence is left: names of services and file types may stay. */
const translated = (text: string) => { for (const l of LANGUAGES) {
  const out = localize(text, l);
  expect([text, l, SCRIPT[l].test(out)]).toEqual([text, l, true]);
  expect([text, l, /\b(the|is|not|your|this|for|buyer|invoice)\b/i.test(out)]).toEqual([text, l, false]);
} };

it("every sentence a rule can refuse with has Hindi and Gujarati text", () => {
  // Never shown to a person: replies to payment providers and calls to a function that has no screen.
  const internal = /^(payment link not found|nothing to pay)$/;
  let checked = 0;
  for (const file of ["db/src/invoicePayments", "db/src/promises", "db/src/installments", "db/src/planCash", "db/src/disputes", "db/src/ownerBills", "db/src/buyerDetails", "db/src/buyerReviews", "db/src/offlinePayments", "db/src/paymentProofs", "db/src/askChats", "db/src/deliveries", "db/src/accounts", "db/src/briefing", "db/src/hold", "db/src/businessData", "db/src/buyerAccess", "db/src/buyerProfile", "db/src/cash", "db/src/credit", "db/src/email", "db/src/invites", "db/src/members", "db/src/owner", "db/src/paymentLinks", "db/src/recovery", "db/src/setup", "db/src/signIns", "db/src/statements", "db/src/voice", "db/src/whatsapp", "api/src/ownerRoutes", "api/src/readTable", "api/src/scan", "db/src/books", "db/src/plans", "api/src/books"]) {
    const source = readFileSync(new URL(`../../${file}.ts`, import.meta.url), "utf8");
    for (const [, , text] of source.matchAll(/new (?:RuleError|PaymentError|NotFoundError)\(\s*(["`])((?:(?!\1).)+)\1/g)) {
      if (internal.test(text!)) continue;
      translated(text!.replace(/\$\{[^}]*\}/g, "7"));
      checked++;
    }
  }
  expect(checked).toBeGreaterThan(100);
});

it("credit warnings, setup rules and connection states have Hindi and Gujarati text", () => {
  const bill = (lateness: number, amount = 100_00) => ({ bill: "A", amount, paid: "2026-12-01", lateness });
  for (const history of [[], [9, 9, 9, 0, 0, 0].map((d) => bill(d))]) {
    const c = creditProfile({ history, oldestDays: history.length * 10, brokenDates: 2, disputed: 100, outstanding: 9_000_000, overdue: 0, ownerLimit: 1 } as unknown as Parameters<typeof creditProfile>[0]);
    for (const text of [...c.warnings, ...c.factors.map((f) => f.label)]) translated(text);
  }
  // Every sentence written out in these files, with a number where the code puts a value.
  let checked = 0;
  for (const [file, wanted] of [["api/src/integrations", /row\("\w+", "\w+", (["`])((?:(?!\1).)+)\1/g], ["core/src/setup", /why: (["`])((?:(?!\1).)+)\1/g]] as const)
    for (const [, , text] of readFileSync(new URL(`../../${file}.ts`, import.meta.url), "utf8").matchAll(wanted)) {
      const filled = text!.replace("${mode}", "Razorpay live mode.").replace("${who}", "").replace("${what}", "Reminders and daily briefings").replace(/\$\{config[^`]*?\} may/, "Groq may").replace(/\$\{legal.*$/, "").replace(/\$\{[^}]*\}/g, "7");
      translated(filled); checked++;
    }
  expect(checked).toBeGreaterThan(20);
});

it("every reason an upload can give has Hindi and Gujarati text", () => {
  const source = readFileSync(new URL("../src/tableImport.ts", import.meta.url), "utf8");
  const reasons = [...source.matchAll(/bad\([^"`]*?(?:"[a-z_]+"(?: : "[a-z_]+")?, )?(["`])((?:(?!\1).)+)\1\)/g)].map((m) => m[2]!.replace(/\$\{[^}]*\}/g, "7"));
  expect(reasons.length).toBeGreaterThan(18);
  for (const r of reasons) translated(`Bill date: ${r}`);
  expect(localize('Bill date: "31-31-2026" is not a date; Buyer name: is empty', "hi")).toBe('बिल की तारीख: "31-31-2026" तारीख नहीं है; खरीदार का नाम: खाली है');
  translated("Bill number: A12 is on 2 rows with different details; export one row per bill");
  translated("Bill number: repeats row 4");
  for (const [, , text] of readFileSync(new URL("../src/books.ts", import.meta.url), "utf8").matchAll(/refuse(?::| =) (["`])((?:(?!\1).)+)\1/g)) translated(text!);
});

it("late-payment reasons and what happened to each reminder have Hindi and Gujarati text", () => {
  const seen = new Set<string>();
  const past = (late: number[], amount: number, disputed = false) => late.map((d, i) => ({
    amount, dueDate: `2026-0${i + 1}-01`, paidDate: new Date(Date.UTC(2026, i, 1 + d)).toISOString().slice(0, 10), disputed, paidInParts: false }));
  const base = { invoiceAmount: 500, asOf: "2026-12-25", otherOverdueCount: 0, ignoredReminders: 0, brokenPromises: 0 };
  for (const history of [[], past([4], 100, true), past([9, 9, 30, 40, 45], 100, true), past([5, 5, 5, 5], 500), past([0, 0, 0, 0], 500)])
    for (const dueDate of ["2026-12-30", "2026-12-24", "2026-12-10", "2026-08-01"])
      for (const n of [0, 1, 2]) for (const m of [0, 1, 2])
        for (const r of scoreLatePayment({ ...base, dueDate, history, otherOverdueCount: n, ignoredReminders: n, brokenPromises: m }).reasons) seen.add(r.text);
  for (const kind of ["message", "call", "planned"] as const)
    for (const state of ["simulated", "sending", "submitted", "delivered", "bounced", "complained", "failed", "cancelled", "?", "scheduled", "closed", "dialing", "completed", "busy", "no-answer", "canceled", "rejected", "skipped", "attempt", "requested", "opened", "retry"])
      for (const note of [null, "contact_hours", "temporary", "permanent", "sender_not_allowed", "gave_up", "Buyer opted out of reminders", "10:05 IST; allowed 11:00-19:00"])
        for (const nextAt of [null, "25 Dec, 11:00 IST"]) {
          for (const blocker of [null, "paid", "disputed", "promised", "opted_out"] as const) { const d = describeDelivery({ kind, state, note, nextAt, blocker }); seen.add(d.label); if (d.next) seen.add(d.next); }
          if (!note || state === "retry") seen.add(describeEvent(kind, state, note, nextAt));
        }
  // A note that belongs to another state never reaches a real row.
  for (const text of seen) if (!/^Waiting: (contact_hours|temporary|permanent|sender|gave)/.test(text)) translated(text);
  expect(localize("Not confirmed yet. Wait. Next try after 25 Dec, 11:00 IST.", "gu")).toContain("25 ડિસે, 11:00 IST");
});

it("leaves English, unknown text and names alone", () => {
  expect(localize("is empty", "en")).toBe("is empty");
  expect(localize("Something new", "hi")).toBe("Something new");
  expect(localize("Bill INV-7 is already settled.", "hi")).toBe("बिल INV-7 पहले ही चुकता है।");
  expect(localize("Compared with your ₹0 minimum at the end of each day through 2027-01-23. Only recorded bills and scheduled expenses are included.", "hi")).toBe("2027-01-23 तक हर दिन के अंत में आपके न्यूनतम ₹0 से तुलना। सिर्फ़ दर्ज बिल और तय खर्चे शामिल हैं।");
  expect(localize("Mehta Pvt. Ltd. has no unpaid bill.", "gu")).toBe("Mehta Pvt. Ltd. નું કોઈ બિલ બાકી નથી.");
  expect(new Set(MESSAGES.map(([en]) => en)).size).toBe(MESSAGES.length);
});

it("does little work on a crafted address", () => {
  const bad = ["a. ".repeat(5000), "a. ".repeat(190), "a; ".repeat(190), "Bill ".repeat(119), `${"Bill date: ".repeat(50)}x`, "is on 1 rows ".repeat(45), "Due ".repeat(149), "a · ".repeat(149), "Email, ".repeat(85), "9 bills ".repeat(74), `${"To pay by ".repeat(59)}x`];
  const start = performance.now();
  for (const text of bad) for (const l of LANGUAGES) localize(text, l);
  expect(performance.now() - start).toBeLessThan(500);
});
