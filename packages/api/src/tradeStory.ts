/**
 * M100: the made-up business behind the trade credit walkthrough (docs/trade-credit-walkthrough.md): should I sell to this buyer on
 * credit? Kept apart from the three-minute demo. Dates are counted from today and everything goes through the same functions as real use.
 */
import { randomBytes } from "node:crypto";
import { addDays, DEFAULT_SELLER_SETTINGS, INVOICE_COLUMNS, istDate } from "@rinmukti/core";
import { finishTour, ingestInvoiceCsv, makePromise, saveCashBalance, saveSellerSettings, scoreOpenInvoices, setBuyerDetails, setCreditLimit, setOwnerPin, upsertSeller, type Db } from "@rinmukti/db";

export const TRADE_LOGIN = { code: "TRADE", pin: "2468" };
const BUYERS = { OM: { name: "Om Textiles (fictional)", phone: "+919000000011" }, NEEL: { name: "Neel Fashion (fictional)", phone: "+919000000012" } };
type Bill = { number: string; buyer: keyof typeof BUYERS; due: number; amount: number; issued?: number; paid?: number };

export async function buildTradeStory(db: Db, now: Date) {
  const today = istDate(now), day = (n: number) => addDays(today, n), at = (n: number) => new Date(`${day(n)}T11:00:00+05:30`);
  const seller = await upsertSeller(db, { code: TRADE_LOGIN.code, legalName: "Sample Traders (fictional)", udyamNumber: "UDYAM-DEMO-0000003", enterpriseSize: "SMALL", isTrader: true, city: "Surat", state: "Gujarat" });
  await setOwnerPin(db, seller, TRADE_LOGIN.pin, "Demo Owner");
  await finishTour(db, seller, 0, "OWNER");
  await saveSellerSettings(db, seller, { collections: { ...DEFAULT_SELLER_SETTINGS.collections, cashWarning: { ...DEFAULT_SELLER_SETTINGS.collections.cashWarning, keepAtLeast: 10_000 } } }, "demo", now);

  /** Days are counted from today. */
  const add = async (bills: Bill[], asOf: number) => {
    const r = await ingestInvoiceCsv(db, seller, "books.csv", [INVOICE_COLUMNS.join(","), ...bills.map((b) => {
      const row: Partial<Record<(typeof INVOICE_COLUMNS)[number], string>> = {
        invoice_number: b.number, buyer_code: b.buyer, buyer_name: BUYERS[b.buyer].name, buyer_phone: BUYERS[b.buyer].phone, buyer_language: "en", buyer_city: "Surat",
        invoice_date: day(b.issued ?? b.due - 20), due_date: day(b.due), amount: String(b.amount), ...(b.paid !== undefined && { amount_paid: String(b.amount), paid_on: day(b.paid) }),
      };
      return INVOICE_COLUMNS.map((c) => row[c] ?? "").join(",");
    })].join("\n"), day(asOf));
    if (r.rejected.length || r.skipped.length) throw new Error(`Demo bills not saved: ${JSON.stringify([r.rejected, r.skipped])}`);
  };
  const link = async (buyer: string) => (await db.query<{ token: string }>(
    "update buyers set pay_token = coalesce(pay_token, $3) where seller_id = $1 and buyer_code = $2 returning pay_token as token", [seller, buyer, randomBytes(12).toString("base64url")])).rows[0]!.token;

  // Neel pays on time, and only changed their email.
  await add([1, 2, 3, 4, 5, 6].map((n) => ({ number: `NF-${n}`, buyer: "NEEL" as const, due: -100 + n * 14, amount: 40_000, paid: -101 + n * 14 })), -10);
  // Eight dates Om promised: three kept, five missed by a few days.
  for (let n = 0; n < 8; n++) {
    const due = -84 + n * 9, kept = [0, 1, 4].includes(n), bill: Bill = { number: `OT-${n + 1}`, buyer: "OM", due, amount: 60_000 };
    await add([bill], due + 2);
    const { id } = (await db.query<{ id: number }>("select id::int from invoices where seller_id = $1 and invoice_number = $2", [seller, `OT${n + 1}`])).rows[0]!;
    await makePromise(db, await link("OM"), [id], day(due + 5), at(due + 2));
    await add([{ ...bill, paid: due + (kept ? 5 : 8) }], due + (kept ? 5 : 8));
  }
  // Om's phone number changed ten days ago. The next bill was three times the usual one.
  await setBuyerDetails(db, seller, "OM", { phone: "+919000000021" }, "demo", at(-10));
  await setBuyerDetails(db, seller, "NEEL", { email: "accounts@neel.example" }, "demo", at(-10));
  await add([{ number: "OT-9", buyer: "OM", due: 30, issued: -3, amount: 1_80_000 }], -3);
  await setCreditLimit(db, seller, "OM", 2_00_000_00, now, "demo");
  await saveCashBalance(db, seller, 30_000, today, "demo", now);
  await db.transaction((tx) => scoreOpenInvoices(tx, seller, today));
  return { seller, day, buyerPage: "/b/" + (await link("OM")), order: { order: "100000", cost: "60000", costOn: day(4), restOn: day(19) } };
}
