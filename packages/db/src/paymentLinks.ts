/** Stopping payment links a buyer may have open, before a bill's balance changes under them (M43, M58). */
import type { Db } from "./client";
import { RuleError } from "./errors";
import type { PaymentGateway } from "./payments";

/** Links that can still take money for these bills. Lock them before the bills, as a payment confirmation does, so the two cannot deadlock. */
export async function lockOpenLinks(tx: Db, sellerId: number, invoiceIds: number[], at: Date) {
  return (await tx.query<{ id: number; provider: string; ref: string | null }>(
    `select id, provider, provider_link_id as ref from invoice_payment_links
      where seller_id = $1 and invoice_ids && $2::bigint[] and status in ('created', 'partially_paid') and expires_at > $3
      order by id for update`,
    [sellerId, invoiceIds, at],
  )).rows;
}

/** A link the buyer already opened still charges the old amount, so it is stopped at the gateway first. */
export async function stopOpenLinks(tx: Db, gateway: PaymentGateway, sellerId: number, invoiceIds: number[], at: Date) {
  for (const link of await lockOpenLinks(tx, sellerId, invoiceIds, at)) {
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
