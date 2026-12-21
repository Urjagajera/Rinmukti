// Kept out of @rinmukti/core because it needs node:crypto; core stays free of Node-only modules.
import { createHash } from "node:crypto";

/**
 * Tamper-evident audit log: each entry's hash covers its content AND the previous entry's hash.
 * Editing, inserting or deleting any past entry changes every hash after it, so
 * verifyChain() finds the first broken link. (No blockchain needed.)
 */

export const GENESIS_HASH = "0".repeat(64);

export interface AuditEntryContent {
  seq: number;
  at: string; // ISO timestamp, milliseconds, UTC
  actor: string; // e.g. "system", "owner:TAPI", "gateway:razorpay"
  action: string; // e.g. "owner_task.done", "invoice_payment.confirmed"
  entityType: string; // e.g. "invoice"
  entityId: string;
  payload: unknown;
}

/** JSON with object keys sorted at every level, so the same data always hashes the same. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
    .join(",")}}`;
}

export function hashEntry(prevHash: string, e: AuditEntryContent): string {
  return createHash("sha256")
    .update(prevHash)
    .update("\n")
    .update(stableStringify(e))
    .digest("hex");
}

export interface StoredAuditEntry extends AuditEntryContent {
  prevHash: string;
  hash: string;
}

export interface ChainCheck {
  ok: boolean;
  entries: number;
  /** First sequence number where the chain breaks, and why. */
  brokenAt: number | null;
  problem: string | null;
}

export function verifyChain(entries: StoredAuditEntry[]): ChainCheck {
  let prev = GENESIS_HASH;
  let expectedSeq = 1;
  for (const e of entries) {
    if (e.seq !== expectedSeq) {
      return { ok: false, entries: entries.length, brokenAt: e.seq, problem: `expected entry ${expectedSeq}, found ${e.seq}` };
    }
    if (e.prevHash !== prev) {
      return { ok: false, entries: entries.length, brokenAt: e.seq, problem: "link to previous entry does not match" };
    }
    const { prevHash: _p, hash, ...content } = e;
    if (hashEntry(prev, content) !== hash) {
      return { ok: false, entries: entries.length, brokenAt: e.seq, problem: "entry content was changed" };
    }
    prev = hash;
    expectedSeq++;
  }
  return { ok: true, entries: entries.length, brokenAt: null, problem: null };
}
