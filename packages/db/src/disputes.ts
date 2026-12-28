import { createHash } from "node:crypto";
import type { Db } from "./client";
import { appendAudit } from "./audit";
import { NotFoundError, RuleError } from "./errors";

export const disputeReasons = [
  "Wrong invoice or amount",
  "Goods not received",
  "Damaged or incomplete delivery",
  "Other",
] as const;
export const proofKinds = [
  "Delivery challan",
  "Signed acknowledgement",
  "Transport receipt",
  "Delivery photo",
  "Other proof",
] as const;

/** What a file is by its first bytes, whatever its name says. */
export const fileType = (bytes: Buffer) =>
  bytes.subarray(0, 5).toString() === "%PDF-" ? "application/pdf"
    : bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" ? "image/png"
      : bytes.subarray(0, 3).toString("hex") === "ffd8ff" ? "image/jpeg" : null;

export async function reportDispute(
  db: Db,
  token: string,
  invoice: number,
  reason: string,
  details: string,
  now: Date,
) {
  if (
    !Number.isSafeInteger(invoice) ||
    invoice < 1 ||
    !disputeReasons.some((r) => r === reason) ||
    details.trim().length < 3 ||
    details.length > 1000
  )
    throw new RuleError("Choose an invoice and reason, then describe the problem in 3 to 1,000 characters.");
  return db.transaction(async (tx) => {
    const bill = (
      await tx.query<{ buyer: number; seller: number }>(
        `select b.id::int buyer,i.seller_id::int seller
    from buyers b join invoices i on i.buyer_id=b.id and i.seller_id=b.seller_id
    where b.pay_token=$1 and i.id=$2 and i.status in ('open','part_paid','promise_to_pay')
    for update of b,i`,
        [token, invoice],
      )
    ).rows[0];
    if (!bill) throw new RuleError("This invoice is unavailable or already under review.");
    const row = (
      await tx.query<{ id: number }>(
        `insert into invoice_disputes(invoice_id,buyer_id,reason,details,opened_at)
    values ($1,$2,$3,$4,$5) on conflict do nothing returning id::int`,
        [invoice, bill.buyer, reason, details.trim(), now],
      )
    ).rows[0];
    if (!row) throw new RuleError("This invoice is already under review.");
    await tx.query(
      "update invoices set status='disputed',expected_pay_date=null,disputed_in_past=true,updated_at=$2 where id=$1",
      [invoice, now],
    );
    // Cancel affected promises and plans without registering a broken commitment.
    const promises = await tx.query<{ id: number }>(
      "update invoice_promises set status='cancelled',decided_at=$2 where invoice_id=$1 and status='active' returning id::int",
      [invoice, now],
    );
    const plans = await tx.query<{ id: number }>(
      "update installment_plans set status='cancelled' where invoice_id=$1 and status in ('pending','active') returning id::int",
      [invoice],
    );
    for (const plan of plans.rows)
      await appendAudit(tx, {
        actor: "system:plans",
        action: "plan.cancelled",
        entityType: "installment_plan",
        entityId: plan.id,
        payload: { dispute: row.id },
        at: now,
      });
    await tx.query(
      `update voice_calls set state='cancelled',reason='Invoice disputed' where invoice_id=$1 and state='scheduled'`,
      [invoice],
    );
    await appendAudit(tx, {
      actor: "buyer:" + bill.buyer,
      action: "dispute.opened",
      entityType: "invoice_dispute",
      entityId: row.id,
      payload: { invoice, reason, cancelledPromises: promises.rows.map((p) => p.id) },
      at: now,
    });
    return row;
  });
}

export async function reviewDispute(db: Db, seller: number, id: number, resolve: boolean, response: string, now: Date, actor = "owner:" + seller) {
  return db.transaction(async (tx) => {
    const row = (
      await tx.query<{ invoice: number; status: string }>(
        `select i.id::int invoice,i.status from invoice_disputes d
    join invoices i on i.id=d.invoice_id and i.buyer_id=d.buyer_id
    where d.id=$1 and i.seller_id=$2 and d.resolved_at is null for update of i,d`,
        [id, seller],
      )
    ).rows[0];
    if (!row) throw new RuleError("This dispute is unavailable or already resolved.");
    await tx.query(
      `update invoice_disputes set response=$2,reviewed_at=$3,resolved_at=case when $4 then $3::timestamptz else null end where id=$1`,
      [id, response, now, resolve],
    );
    // Confirmed payments through an earlier link or the books take precedence.
    if (resolve && row.status === "disputed") {
      await tx.query(
        `update invoices set status=case when amount_paid>0 then 'part_paid'::invoice_status else 'open'::invoice_status end,
      updated_at=$2 where id=$1`,
        [row.invoice, now],
      );
    }
    await appendAudit(tx, {
      actor,
      action: resolve ? "dispute.resolved" : "dispute.updated",
      entityType: "invoice_dispute",
      entityId: id,
      payload: { invoice: row.invoice, response },
      at: now,
    });
  });
}

export async function buyerDisputes(db: Db, buyer: number) {
  return (
    await db.query<{
      id: number;
      bill: string;
      reason: string;
      details: string;
      response: string | null;
      closed: boolean;
    }>(
      `
    select d.id::int,i.invoice_number bill,d.reason,d.details,d.response,d.resolved_at is not null as closed
    from invoice_disputes d join invoices i on i.id=d.invoice_id
    where d.buyer_id=$1 and i.buyer_id=$1 order by d.id desc`,
      [buyer],
    )
  ).rows;
}

export async function disputeDesk(db: Db, seller: number) {
  const cases = (
    await db.query(
      `select d.id::int,d.invoice_id::int invoice,i.invoice_number bill,b.name,i.status,
  ((i.amount-i.amount_paid)*100)::float8 balance,d.reason,d.details,d.opened_at opened,d.response,d.reviewed_at reviewed,d.resolved_at closed
  from invoice_disputes d join invoices i on i.id=d.invoice_id join buyers b on b.id=d.buyer_id
  where i.seller_id=$1 order by d.resolved_at nulls first,d.id desc`,
      [seller],
    )
  ).rows;
  const bills = (
    await db.query(
      `select i.id::int,i.invoice_number bill,b.name from invoices i join buyers b on b.id=i.buyer_id
   where i.seller_id=$1 order by i.invoice_date desc,i.id desc`,
      [seller],
    )
  ).rows;
  const files = (
    await db.query(
      `select f.id::int,f.invoice_id::int invoice,f.kind,f.filename,f.added_at added,octet_length(f.content) bytes
   from delivery_evidence f join invoices i on i.id=f.invoice_id where i.seller_id=$1 order by f.id desc`,
      [seller],
    )
  ).rows;
  return { cases, bills, files };
}

export async function attachProof(
  db: Db,
  seller: number,
  invoice: number,
  kind: string,
  name: string,
  bytes: Buffer,
  now: Date,
  actor = "owner:" + seller,
) {
  const mime = fileType(bytes);
  if (!mime || !proofKinds.some((k) => k === kind))
    throw new RuleError("Choose a proof type and upload a PDF, JPEG or PNG.");
  const digest = createHash("sha256").update(bytes).digest("hex");
  const filename = name.replace(/[\x00-\x1f\\/]/g, "_").slice(0, 160);
  return db.transaction(async (tx) => {
    const file = (
      await tx.query<{ id: number }>(
        `insert into delivery_evidence(invoice_id,kind,filename,mime,digest,content,added_at)
    select id,$3,$4,$5,$6,$7,$8 from invoices where id=$1 and seller_id=$2
    on conflict do nothing returning id::int`,
        [invoice, seller, kind, filename, mime, digest, bytes, now],
      )
    ).rows[0];
    if (!file) throw new RuleError("Invoice unavailable or this file is already attached.");
    await appendAudit(tx, {
      actor,
      action: "delivery.attached",
      entityType: "delivery_evidence",
      entityId: file.id,
      payload: { invoice, kind, digest, size: bytes.length },
      at: now,
    });
    return file;
  });
}

export async function readProof(db: Db, seller: number, id: number) {
  const file = (
    await db.query<{ mime: string; content: Uint8Array }>(
      `select f.mime,f.content from delivery_evidence f
   join invoices i on i.id=f.invoice_id where i.seller_id=$1 and f.id=$2`,
      [seller, id],
    )
  ).rows[0];
  if (!file) throw new NotFoundError("Attachment not found.");
  return file;
}
