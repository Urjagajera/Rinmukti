/**
 * M43: one bill at a time, typed by the owner.
 * - createBill goes through the same checks and transaction as a file import, for a buyer already saved.
 * - correctBill changes dates or the total of an unpaid bill, with a reason in the audit log. Money received is never
 *   changed here, and a bill that is settled, promised, disputed or on a plan has to be settled there first.
 */
import { createHash } from "node:crypto";
import { buyerNameKey, parseTable, type ImportField } from "@rinmukti/core";
import { appendAudit } from "./audit";
import type { Db } from "./client";
import { NotFoundError, RuleError } from "./errors";
import { importInvoices } from "./invoiceImport";
import { scoreOpenInvoices } from "./invoices";
import { loadSellerSettings } from "./loadSettings";
import type { PaymentGateway } from "./payments";

export interface NewBill {
  /** A saved buyer, or newBuyer for the first bill of one. */
  buyerCode?: string;
  newBuyer?: { name: string; phone?: string };
  number: string;
  invoiceDate: string;
  /** May be left out when the business has usual credit days. */
  dueDate?: string;
  /** Rupees as typed. */
  amount: string;
  /** Already received before today, if any. */
  received?: string;
}

/** `submission` is one id per opened form, so a double click or a retry saves one bill. */
export async function createBill(db: Db, sellerId: number, bill: NewBill, submission: string, today: string, actor: string) {
  const known = (await db.query<{ code: string; name: string }>("select buyer_code as code, name from buyers where seller_id = $1", [sellerId])).rows;
  const buyer = bill.newBuyer ? { code: "", name: bill.newBuyer.name } : known.find((b) => b.code === bill.buyerCode?.toUpperCase());
  if (!buyer) throw new NotFoundError("Choose one of your buyers.");
  const { creditDays, language } = (await loadSellerSettings(db, sellerId)).billing;

  const fields: ImportField[] = ["invoice_number", "buyer_code", "buyer_name", "invoice_date", "due_date", "amount", "amount_paid", "buyer_phone"];
  const parsed = parseTable(
    [fields, [bill.number, buyer.code, buyer.name, bill.invoiceDate, bill.dueDate ?? "", bill.amount, bill.received ?? "", bill.newBuyer?.phone ?? ""]],
    0,
    Object.fromEntries(fields.map((f, i) => [f, i])),
    { ...(creditDays !== null ? { creditDays } : {}), ...(language ? { language } : {}) },
  );
  const row = parsed.rows[0];
  if (!row) throw new RuleError(parsed.rejected[0]?.reason ?? "Check the bill number, dates and amounts.");
  if (parsed.badPhones) throw new RuleError("Enter a 10-digit phone number, or leave it empty.");

  const sha256 = createHash("sha256").update(JSON.stringify(["manual-bill", submission, bill])).digest("hex");
  const saved = async () => {
    const same = await db.query("select 1 from invoice_intake_batches where seller_id = $1 and file_sha256 = $2", [sellerId, sha256]);
    if (!same.rows.length) return null;
    return (await db.query<{ id: number; number: string }>(
      "select id::int, invoice_number as number from invoices where seller_id = $1 and invoice_number = $2", [sellerId, row.invoice_number],
    )).rows[0] ?? null;
  };
  const before = await saved();
  if (before) return before;
  if (bill.newBuyer) {
    // The same firm typed again must not become a second buyer, and must not be merged without the owner knowing.
    const same = known.find((b) => buyerNameKey(b.name) === buyerNameKey(buyer.name));
    if (same) throw new RuleError(`You already have ${same.name} (${same.code}). Choose them from the list.`);
  }
  try {
    await importInvoices(db, sellerId, { name: "Typed by the owner", sha256, createOnly: true }, parsed, today, actor);
  } catch (e) {
    // The other half of a double submission may have won the race: then this one succeeded too.
    const same = e instanceof RuleError ? await saved() : null;
    if (same) return same;
    throw e;
  }
  return (await saved())!;
}

export async function getOwnerBill(db: Db, sellerId: number, id: number) {
  const bill = (await db.query<{
    id: number; number: string; buyerCode: string; buyerName: string; invoiceDate: string; dueDate: string;
    amount: number; received: number; status: string; onPlan: boolean;
  }>(
    `select i.id::int, i.invoice_number as number, b.buyer_code as "buyerCode", b.name as "buyerName", i.invoice_date::text as "invoiceDate",
            i.due_date::text as "dueDate", i.amount::float8 as amount, i.amount_paid::float8 as received, i.status::text as status,
            exists (select 1 from installment_plans p where p.invoice_id = i.id and p.status in ('pending', 'active')) as "onPlan"
       from invoices i join buyers b on b.id = i.buyer_id where i.id = $1 and i.seller_id = $2`,
    [id, sellerId],
  )).rows[0];
  if (!bill) throw new NotFoundError("No such bill");
  const { onPlan, ...rest } = bill;
  return { ...rest, locked: whyLocked(bill.status, onPlan) };
}

function whyLocked(status: string, onPlan: boolean): string | null {
  if (status === "paid" || status === "written_off") return "This bill is settled, so it cannot be changed.";
  if (status === "disputed") return "Resolve the dispute before changing this bill.";
  if (onPlan) return "This bill has an installment plan. Decline or finish the plan before changing it.";
  if (status === "promise_to_pay") return "The buyer promised a date for this bill. It can be changed after that date passes.";
  return null;
}

export interface BillCorrection {
  invoiceDate: string;
  dueDate: string;
  amount: number;
  reason: string;
}

export async function correctBill(
  db: Db, gateway: PaymentGateway, sellerId: number, id: number, to: BillCorrection, today: string, actor: string, at: Date,
) {
  const reason = to.reason.trim();
  if (reason.length < 3) throw new RuleError("Say why the bill is changing (at least 3 characters).");
  if (to.dueDate < to.invoiceDate) throw new RuleError("The due date is before the bill date.");
  return db.transaction(async (tx) => {
    const liveLinks = async () => (await tx.query<{ id: number; provider: string; ref: string | null }>(
      `select id, provider, provider_link_id as ref from invoice_payment_links
        where seller_id = $1 and $2::bigint = any(invoice_ids) and status in ('created', 'partially_paid') and expires_at > $3
        order by id for update`,
      [sellerId, id, at],
    )).rows;
    await liveLinks(); // links before the bill, the same order as a payment confirmation, so the two cannot deadlock
    const locked = await tx.query("select 1 from invoices where id = $1 and seller_id = $2 for update", [id, sellerId]);
    if (!locked.rows.length) throw new NotFoundError("No such bill");
    const bill = await getOwnerBill(tx, sellerId, id);
    if (bill.locked) throw new RuleError(bill.locked);
    if (Math.round(to.amount * 100) <= Math.round(bill.received * 100)) {
      throw new RuleError(bill.received > 0
        ? "The total must be more than what the buyer has already paid."
        : "Enter an amount above zero.");
    }
    const before = { invoiceDate: bill.invoiceDate, dueDate: bill.dueDate, amount: bill.amount };
    const after = { invoiceDate: to.invoiceDate, dueDate: to.dueDate, amount: to.amount };
    if (JSON.stringify(before) === JSON.stringify(after)) return { changed: false };

    if (Math.round(before.amount * 100) !== Math.round(after.amount * 100)) {
      // A link the buyer already opened still charges the old amount, so it is stopped at the gateway first.
      for (const link of await liveLinks()) {
        if (!link.ref || (link.provider !== gateway.name && link.provider !== "mock")) {
          throw new RuleError("The buyer is opening a payment link right now. Try again in a few minutes.");
        }
        try {
          if (link.provider === gateway.name) await gateway.cancelLink(link.ref);
        } catch {
          throw new RuleError("The buyer has an open payment link that could not be stopped. They may be paying now. Check Payments, then try again.");
        }
        await tx.query("update invoice_payment_links set status = 'cancelled', updated_at = $2 where id = $1", [link.id, at]);
      }
    }

    // Goods counted as accepted on the bill date move with it; a later acceptance date stays.
    await tx.query(
      `update invoices set acceptance_date = case when acceptance_date = invoice_date then $2::date else greatest(acceptance_date, $2::date) end,
         invoice_date = $2, due_date = $3, amount = $4, updated_at = $5 where id = $1`,
      [id, to.invoiceDate, to.dueDate, to.amount, at],
    );
    if (before.dueDate !== after.dueDate) {
      // An open call task whose day is now in the future goes back into the plan below; calls set from the old date stop.
      await tx.query(
        `update invoice_reminders set status = 'cancelled', decided_at = $4
          where invoice_id = $1 and status = 'owner_action' and owner_done_at is null and $2::date + offset_days > $3::date`,
        [id, to.dueDate, today, at],
      );
      await tx.query("update voice_calls set state = 'cancelled', reason = 'Due date corrected' where invoice_id = $1 and state = 'scheduled'", [id]);
    }
    await appendAudit(tx, { actor, action: "invoice.corrected", entityType: "invoice", entityId: id, payload: { before, after, reason }, at });
    await scoreOpenInvoices(tx, sellerId, today); // also moves the planned reminders
    return { changed: true };
  });
}
