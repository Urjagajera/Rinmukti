/**
 * M75: the made-up business behind the three-minute demo (docs/demo-script.md). Every figure is the shared example in
 * docs/15-collections-roadmap.md, with dates counted from today, so the screens match the script on any day.
 * It goes through the same functions as real use: imports, reminders, promises, disputes and plan requests.
 */
import { randomBytes } from "node:crypto";
import { addDays, DEFAULT_SELLER_SETTINGS, INVOICE_COLUMNS, istDate } from "@rinmukti/core";
import {
  addOutgoing, dispatchReminders, finishTour, ingestInvoiceCsv, makePromise, memoryOutbox, proposePlan, reportDispute, saveCashBalance,
  saveSellerSettings, scoreOpenInvoices, setOwnerPin, upsertSeller, type Db,
} from "@rinmukti/db";

export const DEMO_LOGIN = { code: "SAMPLE", pin: "2468" };

const BUYERS = {
  MEHTA: { name: "Mehta Garments", phone: "+919000000001" },
  LOTUS: { name: "Lotus Mills", phone: "+919000000002" },
  RUPA: { name: "Rupa Boutique", phone: "+919000000003" },
  KIRAN: { name: "Kiran Tailors", phone: "+919000000004" },
};
type Bill = { number: string; buyer: keyof typeof BUYERS; due: number; amount: number; paid?: number };

export async function buildDemoStory(db: Db, now: Date, baseUrl = "http://localhost:8787") {
  const today = istDate(now);
  const day = (n: number) => addDays(today, n);
  const at = (n: number) => new Date(`${day(n)}T11:00:00+05:30`);
  const seller = await upsertSeller(db, {
    code: DEMO_LOGIN.code, legalName: "Sample Fabrics (fictional)", udyamNumber: "UDYAM-DEMO-0000002",
    enterpriseSize: "SMALL", isTrader: false, city: "Pune", state: "Maharashtra",
  });
  await setOwnerPin(db, seller, DEMO_LOGIN.pin, "Demo Owner");
  await finishTour(db, seller, 0, "OWNER"); // so the first screen is the shortage, not the tour
  await saveSellerSettings(db, seller, {
    collections: { ...DEFAULT_SELLER_SETTINGS.collections, cashWarning: { ...DEFAULT_SELLER_SETTINGS.collections.cashWarning, keepAtLeast: 10_000 } },
  }, "demo", now);

  /** Days are counted from today. A bill is dated 30 days before it is due. */
  const add = async (bills: Bill[], asOf: number) => {
    const r = await ingestInvoiceCsv(db, seller, "books.csv", [INVOICE_COLUMNS.join(","), ...bills.map((b) => {
      const row: Partial<Record<(typeof INVOICE_COLUMNS)[number], string>> = {
        invoice_number: b.number, buyer_code: b.buyer, buyer_name: BUYERS[b.buyer].name, buyer_phone: BUYERS[b.buyer].phone, buyer_language: "en",
        buyer_city: "Pune", invoice_date: day(b.due - 30), due_date: day(b.due), amount: String(b.amount),
        ...(b.paid !== undefined && { amount_paid: String(b.amount), paid_on: day(b.paid) }),
      };
      return INVOICE_COLUMNS.map((c) => row[c] ?? "").join(",");
    })].join("\n"), day(asOf));
    if (r.rejected.length || r.skipped.length) throw new Error(`Demo bills not saved: ${JSON.stringify([r.rejected, r.skipped])}`);
  };
  const id = async (number: string) => Number((await db.query<{ id: number }>("select id from invoices where seller_id = $1 and invoice_number = $2", [seller, number])).rows[0]!.id);
  const link = async (buyer: keyof typeof BUYERS) => (await db.query<{ token: string }>(
    "update buyers set pay_token = coalesce(pay_token, $3) where seller_id = $1 and buyer_code = $2 returning pay_token as token",
    [seller, buyer, randomBytes(12).toString("base64url")])).rows[0]!.token;

  // Paid bills: Mehta pays about two weeks late and is getting slower, the others pay on time.
  await add([
    { number: "SF-81", buyer: "MEHTA", due: -150, amount: 90_000, paid: -140 }, { number: "SF-86", buyer: "MEHTA", due: -120, amount: 1_10_000, paid: -109 },
    { number: "SF-84", buyer: "LOTUS", due: -130, amount: 60_000, paid: -130 }, { number: "SF-90", buyer: "LOTUS", due: -100, amount: 75_000, paid: -101 },
    { number: "SF-88", buyer: "RUPA", due: -110, amount: 35_000, paid: -110 }, { number: "SF-95", buyer: "RUPA", due: -75, amount: 42_000, paid: -76 },
    { number: "SF-91", buyer: "KIRAN", due: -95, amount: 28_000, paid: -93 },
  ], -76);
  // Three dates Mehta gave before: one kept, two missed by about ten days.
  for (const [number, due, promised, paid] of [["SF-97", -76, -64, -64], ["SF-104", -52, -42, -32], ["SF-110", -30, -20, -9]] as const) {
    const bill: Bill = { number, buyer: "MEHTA", due, amount: 80_000 };
    await add([bill], due + 2);
    await makePromise(db, await link("MEHTA"), [await id(number.replace("-", ""))], day(promised), at(due + 2));
    await add([{ ...bill, paid }], paid);
  }
  await add([
    { number: "SF-118", buyer: "MEHTA", due: -4, amount: 2_00_000 }, { number: "SF-121", buyer: "KIRAN", due: -6, amount: 45_000 },
    { number: "SF-124", buyer: "LOTUS", due: 18, amount: 85_000 }, { number: "SF-126", buyer: "RUPA", due: 22, amount: 38_000 },
  ], -5);
  // The daily run of the last few days, so a Sunday or a holiday only moves the message to the next working day.
  for (let n = -4; n < 0; n++) {
    if (n === -2) await reportDispute(db, await link("KIRAN"), await id("SF121"), "Damaged or incomplete delivery", "Two rolls arrived with a tear.", at(n));
    await dispatchReminders(db, seller, at(n), memoryOutbox(), { baseUrl });
  }
  await db.transaction((tx) => scoreOpenInvoices(tx, seller, today));

  await addOutgoing(db, seller, { name: "Staff pay", amount: 1_20_000, firstDue: day(4), repeats: "once" }, today, "demo", now);
  await saveCashBalance(db, seller, 70_000, today, "demo", now);
  // Mehta's answer to the reminder. It waits for the owner, and changes no figure until then.
  await proposePlan(db, await link("MEHTA"), await id("SF118"), [day(3), day(7)], ["20000", "180000"], now);
  return { buyerPage: "/b/" + (await link("MEHTA")), payroll: day(4), first: day(3), second: day(7) };
}
