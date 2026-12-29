/**
 * Prepares the owner dashboard demo in one step (synthetic, fictional data only):
 *   npm run owner:demo                          seller TAPI, PIN 2468, 40 buyers, reminders sent at 11:00 IST
 *   npm run owner:demo -- --pin 1357 --buyers 25 --as-of 2026-12-17
 *
 * Creates the demo seller, sets the owner PIN, imports a generated books export, scores the invoices
 * and runs one reminder round (messages go to an in-memory outbox; nothing leaves this machine).
 * Running it again is safe: the same file is recognised and nothing is counted twice.
 *
 *   --simulate-payments 5   then 5 reminded buyers pay everything through their reminder link, using the
 *                           real M10 path (payment link, signed mock-gateway webhook, allocation, receipt).
 *                           Fictional demo payments only; they are dated today.
 */
import { parseArgs } from "node:util";
import { addDays } from "@rinmukti/core";
import { DEMO_SELLER, generateInvoices, invoicesToCsv } from "@rinmukti/seed";
import { connect } from "../client";
import { migrate } from "../migrate";
import { ingestInvoiceCsv, upsertSeller } from "../invoices";
import { dispatchReminders, memoryOutbox } from "../reminders";
import { setOwnerPin } from "../owner";
import { addOutgoing, getCashView, saveCashBalance } from "../cash";
import { createInvoicePaymentLink } from "../invoicePayments";
import { mockGateway, simulateMockPayment } from "../payments";

const { values } = parseArgs({
  options: {
    pin: { type: "string", default: "2468" },
    "owner-name": { type: "string", default: "Demo Owner" },
    buyers: { type: "string", default: "40" },
    seed: { type: "string", default: "42" },
    "as-of": { type: "string", default: new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10) },
    "base-url": { type: "string", default: process.env.PUBLIC_BASE_URL ?? "http://localhost:8787" },
    "simulate-payments": { type: "string", default: "0" },
  },
});

const asOf = values["as-of"]!;
const db = await connect();
try {
  await migrate(db);
  const sellerId = await upsertSeller(db, DEMO_SELLER);
  await setOwnerPin(db, sellerId, values.pin!, values["owner-name"]);

  const data = generateInvoices(Number(values.buyers), Number(values.seed), asOf);
  const r = await ingestInvoiceCsv(db, sellerId, `invoices_${asOf}.csv`, invoicesToCsv(data.rows), asOf);
  console.log(
    `Invoices: ${r.totalRows} rows, ${r.invoicesCreated} created, ${r.invoicesUpdated} updated, ${r.skipped.length} paid and skipped` +
      (r.duplicateOfBatchId ? ` (same file as batch ${r.duplicateOfBatchId})` : ""),
  );

  const at = new Date(`${asOf}T11:00:00+05:30`);
  const d = await dispatchReminders(db, sellerId, at, memoryOutbox(), { baseUrl: values["base-url"]! });
  console.log(`Reminders at 11:00 IST: ${d.messagesSent} messages, ${d.invoicesCovered} invoices, ${d.ownerTasks} owner tasks`);

  const payers = Number(values["simulate-payments"]);
  if (payers > 0) {
    const gateway = mockGateway({ publicBaseUrl: values["base-url"]! });
    const buyers = await db.query<{ pay_token: string; name: string }>(
      `select distinct b.pay_token, b.name, b.id from reminder_messages m join buyers b on b.id = m.buyer_id
        where m.seller_id = $1 and b.pay_token is not null
          and not exists (select 1 from invoice_payment_links l where l.buyer_id = b.id and l.status = 'paid')
        order by b.id limit $2`,
      [sellerId, payers],
    );
    for (const b of buyers.rows) {
      const link = await createInvoicePaymentLink(db, gateway, b.pay_token, "all").catch(() => null);
      if (!link) continue; // nothing payable (e.g. only disputed invoices)
      const providerLinkId = link.shortUrl.split("/").pop()!;
      const { result } = await simulateMockPayment(db, gateway, providerLinkId);
      console.log(`  ${b.name} paid ${link.invoiceIds.length} invoice(s) through the link: ${result.receiptPath ?? result.outcome}`);
    }
  }

  // A made-up bank balance and bills, so the cash warning has something to show. Only when none are saved.
  // After the payments above, so the balance already holds them and the warning stays.
  const cash = await getCashView(db, sellerId, asOf);
  if (!cash.balance && cash.outgoings.length === 0) {
    const actor = "demo";
    await addOutgoing(db, sellerId, { name: "Wages", amount: 120_000, firstDue: addDays(asOf, 5), repeats: "weekly" }, asOf, actor, at);
    await addOutgoing(db, sellerId, { name: "Main supplier", amount: 1_800_000, firstDue: addDays(asOf, 7), repeats: "once" }, asOf, actor, at);
    await saveCashBalance(db, sellerId, 450_000, asOf, actor, at);
    const f = (await getCashView(db, sellerId, asOf)).forecast!;
    console.log(`Cash warning: ${f.level}${f.expected.shortOn ? `, short from ${f.expected.shortOn} by ${f.expected.gap}` : ""}`);
  }

  console.log(`\nOwner sign-in: business code ${DEMO_SELLER.code}, PIN ${values.pin} (demo data only)`);
} finally {
  await db.close();
}
