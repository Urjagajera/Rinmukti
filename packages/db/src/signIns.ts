/**
 * M56: the devices a person is signed in on. Everything here is about one person: memberId 0 is the owner who registered.
 * A new role, a new PIN, a removal and a recovery still end every sign-in at once, through the session version.
 */
import { appendAudit } from "./audit";
import type { Db } from "./client";
import { NotFoundError } from "./errors";

/** Who a sign-in belongs to. */
export interface Person { sellerId: number; memberId: number }

/** Last use is saved at most this often, so reading a page does not write each time. */
const SEEN_EVERY_MS = 5 * 60_000;
const KEEP_DAYS = 30;

export async function addSignIn(db: Db, p: Person & { version: number }, s: { id: string; device: string; expiresAt: Date }, at: Date) {
  await db.query("delete from sign_ins where seller_id = $1 and member_id = $2 and expires_at < $3::timestamptz - make_interval(days => $4)", [p.sellerId, p.memberId, at, KEEP_DAYS]);
  await db.query(
    `insert into sign_ins (id, seller_id, member_id, version, device, created_at, last_seen_at, expires_at) values ($1, $2, $3, $4, $5, $6, $6, $7)`,
    [s.id, p.sellerId, p.memberId, p.version, s.device, at, s.expiresAt]);
}

/** Whether this sign-in still counts, noting that it was used. */
export async function useSignIn(db: Db, p: Person, id: string, at: Date): Promise<boolean> {
  const row = (await db.query<{ seen: Date }>(
    "select last_seen_at as seen from sign_ins where id = $1 and seller_id = $2 and member_id = $3 and ended_at is null", [id, p.sellerId, p.memberId])).rows[0];
  if (!row) return false;
  if (at.getTime() - new Date(row.seen).getTime() >= SEEN_EVERY_MS) await db.query("update sign_ins set last_seen_at = $2 where id = $1", [id, at]);
  return true;
}

export async function listSignIns(db: Db, p: Person & { version: number }, at: Date) {
  return (await db.query<{ id: string; device: string; since: Date; lastSeen: Date }>(
    `select id::text, device, created_at as since, last_seen_at as "lastSeen" from sign_ins
      where seller_id = $1 and member_id = $2 and version = $3 and ended_at is null and expires_at > $4 order by last_seen_at desc, created_at desc`,
    [p.sellerId, p.memberId, p.version, at])).rows;
}

/** Ends this person's sign-in on one device, or with `except` on every other device. Counts from the next request. */
export async function endSignIns(db: Db, p: Person & { version: number }, which: { id: string } | { except: string }, actor: string, at: Date): Promise<number> {
  return db.transaction(async (tx) => {
    const one = "id" in which;
    const ended = (await tx.query<{ device: string }>(
      `update sign_ins set ended_at = $4 where seller_id = $1 and member_id = $2 and ended_at is null and expires_at > $4 and version = $5
         and id ${one ? "=" : "<>"} $3 returning device`,
      [p.sellerId, p.memberId, one ? which.id : which.except, at, p.version])).rows;
    if (one && !ended.length) throw new NotFoundError("This device is already signed out.");
    // Alerts outlast a sign-in that ran out, so "every other device" ends those too.
    if (!one) await tx.query("delete from alert_devices where sign_in_id in (select id from sign_ins where seller_id = $1 and member_id = $2 and id <> $3)", [p.sellerId, p.memberId, which.except]);
    if (ended.length) {
      await appendAudit(tx, {
        actor, action: "session.ended", entityType: p.memberId ? "member" : "seller", entityId: p.memberId || p.sellerId,
        payload: { devices: ended.map((d) => d.device) }, at });
    }
    return ended.length;
  });
}
