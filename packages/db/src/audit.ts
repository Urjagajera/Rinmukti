import type { Db } from "./client";
import { hashEntry, verifyChain, type ChainCheck, type StoredAuditEntry } from "./auditChain";

export interface AuditInput {
  actor: string;
  action: string;
  entityType: string;
  entityId: string | number;
  payload: unknown;
  at?: Date;
}

/**
 * Appends one entry to the hash-chained audit log. Must run inside a transaction: the row lock
 * on audit_head serialises writers so sequence numbers and links never collide.
 */
export async function appendAudit(tx: Db, input: AuditInput): Promise<StoredAuditEntry> {
  const head = await tx.query<{ last_seq: string; last_hash: string }>(
    "select last_seq::text, last_hash from audit_head where id = 1 for update",
  );
  const prevHash = head.rows[0]!.last_hash;
  // Round-trip through JSON so the hashed payload is exactly what jsonb will give back.
  const payload = JSON.parse(JSON.stringify(input.payload ?? {}));
  const content = {
    seq: Number(head.rows[0]!.last_seq) + 1,
    at: (input.at ?? new Date()).toISOString(),
    actor: input.actor,
    action: input.action,
    entityType: input.entityType,
    entityId: String(input.entityId),
    payload,
  };
  const hash = hashEntry(prevHash, content);
  await tx.query(
    `insert into audit_log (seq, at, actor, action, entity_type, entity_id, payload, prev_hash, hash)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [content.seq, content.at, content.actor, content.action, content.entityType, content.entityId,
     JSON.stringify(payload), prevHash, hash],
  );
  await tx.query("update audit_head set last_seq = $1, last_hash = $2 where id = 1", [content.seq, hash]);
  return { ...content, prevHash, hash };
}

export async function readAuditLog(db: Db, filter: { entityType?: string; entityId?: string } = {}) {
  const rows = await db.query<Record<string, unknown>>(
    `select seq::text, at, actor, action, entity_type, entity_id, payload, prev_hash, hash
       from audit_log
      where ($1::text is null or entity_type = $1) and ($2::text is null or entity_id = $2)
      order by audit_log.seq`, // the table column, not the text-cast output column (which sorts "10" before "2")
    [filter.entityType ?? null, filter.entityId ?? null],
  );
  return rows.rows.map(
    (r): StoredAuditEntry => ({
      seq: Number(r.seq),
      at: (r.at instanceof Date ? r.at : new Date(String(r.at))).toISOString(),
      actor: String(r.actor),
      action: String(r.action),
      entityType: String(r.entity_type),
      entityId: String(r.entity_id),
      payload: typeof r.payload === "string" ? JSON.parse(r.payload) : r.payload,
      prevHash: String(r.prev_hash),
      hash: String(r.hash),
    }),
  );
}

/** Recomputes the whole chain and checks it ends at the recorded head. */
export async function verifyAuditLog(db: Db): Promise<ChainCheck> {
  const entries = await readAuditLog(db);
  const result = verifyChain(entries);
  if (!result.ok) return result;
  const head = await db.query<{ last_seq: string; last_hash: string }>(
    "select last_seq::text, last_hash from audit_head where id = 1",
  );
  const last = entries.at(-1);
  const h = head.rows[0]!;
  if (Number(h.last_seq) !== (last?.seq ?? 0) || (last && h.last_hash !== last.hash)) {
    return { ok: false, entries: entries.length, brokenAt: last?.seq ?? 0, problem: "entries missing from the end of the log" };
  }
  return result;
}
