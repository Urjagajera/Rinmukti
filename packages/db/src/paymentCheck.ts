/**
 * Asking the gateway what a payment link received, for when its message (webhook) is late, lost or cannot
 * reach this server. What it finds is posted by the same code as a webhook, so money still counts once.
 */
import type { Db } from "./client";
import { recordGatewayEvent, type PaymentGateway } from "./payments";

/** Links that may have been paid without us knowing. One day after expiry covers a payment made at the last minute; one we could not settle is asked about until it is. */
const OPEN = "status in ('created', 'partially_paid') and provider_link_id is not null and (expires_at > now() - interval '1 day' or unconfirmed_since is not null)";

/**
 * Checks one link. False when the gateway could not be asked. A link is asked about once per 20 seconds at most,
 * on every server together, so refreshing a page cannot flood the gateway.
 */
async function checkLink(db: Db, gateway: PaymentGateway, id: number, force = false): Promise<boolean> {
  const link = (await db.query<{ ref: string }>(
    `update invoice_payment_links set updated_at = now()
      where id = $1 and provider = $2 and ${OPEN} and ($3 or updated_at < now() - interval '20 seconds')
      returning provider_link_id as ref`,
    [id, gateway.name, force],
  )).rows[0];
  if (!link || !gateway.readPayments) return true;
  try {
    const payments = await gateway.readPayments(link.ref);
    for (const payment of payments.filter((p) => p.status === "captured")) {
      await recordGatewayEvent(db, gateway, {
        event: "payment_link.paid", source: "asked", payload: { payment_link: { entity: { id: link.ref } }, payment: { entity: payment } },
      }, `asked:${payment.id}`);
    }
    // "authorized": the buyer's bank has agreed, but the gateway has not taken the money yet.
    await db.query("update invoice_payment_links set unconfirmed_since = case when $2 then coalesce(unconfirmed_since, now()) end where id = $1",
      [id, payments.some((p) => p.status === "authorized")]);
    return true;
  } catch (e) {
    await db.query("update invoice_payment_links set unconfirmed_since = coalesce(unconfirmed_since, now()) where id = $1", [id]);
    console.warn("Could not check a payment link:", e instanceof Error ? e.message : "unknown error");
    return false;
  }
}

/** Before showing or charging a buyer: were the payments they opened made? */
export async function checkBuyerPayments(db: Db, gateway: PaymentGateway, token: string) {
  if (!gateway.readPayments) return;
  const links = (await db.query<{ id: number }>(
    `select l.id from invoice_payment_links l join buyers b on b.id = l.buyer_id
      where b.pay_token = $1 and l.provider = $2 and l.${OPEN} order by l.id desc limit 3`,
    [token, gateway.name],
  )).rows;
  await Promise.all(links.map((l) => checkLink(db, gateway, Number(l.id))));
}

/** Before a reminder run, so a buyer who has paid is not chased. Least recently checked first. */
export async function checkOpenPayments(db: Db, gateway: PaymentGateway, renew: () => Promise<void> = async () => {}) {
  if (!gateway.readPayments) return;
  const links = (await db.query<{ id: number }>(
    `select id from invoice_payment_links where provider = $1 and ${OPEN} order by updated_at, id limit 50`, [gateway.name],
  )).rows;
  let failed = 0;
  for (const l of links) {
    await renew();
    if (!(await checkLink(db, gateway, Number(l.id))) && ++failed === 3) return; // the gateway is down: leave the rest for the next run
  }
}

/** The buyer is back from the gateway. Returns their receipt once the payment is confirmed. */
export async function receiptAfterReturn(db: Db, gateway: PaymentGateway, providerLinkId: string, paymentId: string): Promise<string | null> {
  const receipt = async () => (await db.query<{ token: string }>(
    "select receipt_token as token from invoice_gateway_payments where provider = $1 and provider_payment_id = $2", [gateway.name, paymentId],
  )).rows[0]?.token ?? null;
  const known = await receipt(); // the webhook may have been faster
  if (known) return known;
  const link = (await db.query<{ id: number }>(
    "select id from invoice_payment_links where provider = $1 and provider_link_id = $2", [gateway.name, providerLinkId],
  )).rows[0];
  if (link) await checkLink(db, gateway, Number(link.id), true);
  return receipt();
}
