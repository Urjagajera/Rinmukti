import { parseArgs } from "node:util";
import { formatInr, istDate } from "@rinmukti/core";
import { DEMO_SELLER } from "@rinmukti/seed";
import { connect } from "../client";
import { migrate } from "../migrate";
import { scoreOpenInvoices, sellerIdByCode } from "../invoices";
import { dispatchReminders, getOwnerTasks, memoryOutbox, setBuyerContactPreference } from "../reminders";

const { values } = parseArgs({
  options: {
    seller: { type: "string", default: DEMO_SELLER.code },
    now: { type: "string" }, // e.g. 2026-12-17T11:00:00+05:30
    "base-url": { type: "string", default: process.env.PUBLIC_BASE_URL ?? "http://localhost:8787" },
    "opt-out": { type: "string" }, // buyer code
    "opt-in-whatsapp": { type: "string" }, // buyer code
    show: { type: "string", default: "3" },
  },
});

const db = await connect();
try {
  await migrate(db);
  const sellerId = await sellerIdByCode(db, values.seller!);
  if (sellerId === null) throw new Error(`unknown seller ${values.seller}; load invoices first (npm run invoices:intake)`);
  const now = values.now ? new Date(values.now) : new Date();
  if (Number.isNaN(now.getTime())) throw new Error(`invalid --now ${values.now}`);

  if (values["opt-out"]) {
    await setBuyerContactPreference(db, sellerId, values["opt-out"], { optedOut: true }, "cli", now);
    console.log(`Buyer ${values["opt-out"]} opted out of reminders.`);
  }
  if (values["opt-in-whatsapp"]) {
    await setBuyerContactPreference(db, sellerId, values["opt-in-whatsapp"], { whatsappOptIn: true }, "cli", now);
    console.log(`Buyer ${values["opt-in-whatsapp"]} opted in to WhatsApp.`);
  }

  const today = istDate(now);
  await db.transaction((tx) => scoreOpenInvoices(tx, sellerId, today)); // fresh bands and plan first
  const outbox = memoryOutbox();
  const r = await dispatchReminders(db, sellerId, now, outbox, { baseUrl: values["base-url"]! });

  console.log(`Reminder run at ${now.toISOString()} (IST date ${today})`);
  console.log(`  messages sent ${r.messagesSent} covering ${r.invoicesCovered} invoices | superseded ${r.superseded} | owner tasks ${r.ownerTasks}`);
  console.log(`  deferred buyers ${r.deferred.length} | blocked reminders ${r.blocked.length}`);
  for (const d of r.deferred.slice(0, 5)) console.log(`    buyer ${d.buyerId} waits until ${d.nextAllowedAt} (${d.blockedBy.join(", ")})`);
  for (const b of r.blocked.slice(0, 5)) console.log(`    invoice ${b.invoiceId} blocked: ${b.rule} - ${b.detail}`);

  for (const m of outbox.sent.slice(0, Number(values.show))) {
    console.log(`\n--- ${m.channel} to ${m.to} (${m.ref}) ---\n${m.body}`);
  }
  const tasks = await getOwnerTasks(db, sellerId);
  if (tasks.length) {
    console.log(`\nOwner tasks (${tasks.length}): call the buyer, offer TReDS discounting, or prepare a case for the MSME ODR portal`);
    for (const t of tasks.slice(0, 10)) {
      console.log(`  ${t.invoiceNumber} ${t.buyerName} ₹${formatInr(t.outstanding)} due ${t.dueDate}` +
        (t.msmedApplies && t.statutoryDueDate ? ` (MSMED due ${t.statutoryDueDate})` : ""));
    }
  }
} finally {
  await db.close();
}
