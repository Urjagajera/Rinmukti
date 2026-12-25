/**
 * M50: invites. An invite carries a role, works once, for three days, for one business. The person who joins gives
 * their own name, number and PIN, and cannot choose the role. This module only ever sees a keyed hash of the code.
 */
import type { Role } from "@rinmukti/core";
import { checkNewPin } from "./accounts";
import { appendAudit } from "./audit";
import type { Db } from "./client";
import { NotFoundError, RuleError } from "./errors";
import { getMember, lockTeam, type By, type Member } from "./members";
import { hashPin } from "./pin";

export const INVITE_DAYS = 3;
const MAX_OPEN = 20;
const OPEN = "used_at is null and cancelled_at is null and expires_at > $2";

export async function listInvites(db: Db, sellerId: number, now: Date) {
  return (await db.query<{ id: number; role: Role; expiresAt: Date; by: string | null }>(
    `select v.id::int, v.role, v.expires_at as "expiresAt", coalesce(m.name, s.owner_name) as by
       from invites v join sellers s on s.id = v.seller_id left join members m on m.id = v.created_by
      where v.seller_id = $1 and v.${OPEN} order by v.id desc`, [sellerId, now])).rows;
}

export async function createInvite(db: Db, sellerId: number, role: Role, digest: string, by: By, at: Date) {
  const expiresAt = new Date(at.getTime() + INVITE_DAYS * 86_400_000);
  return db.transaction(async (tx) => {
    await lockTeam(tx, sellerId, by);
    if ((await listInvites(tx, sellerId, at)).length >= MAX_OPEN) throw new RuleError(`You have ${MAX_OPEN} open invites. Cancel some first.`);
    const id = (await tx.query<{ id: number }>(
      "insert into invites (seller_id, role, code_digest, created_by, created_at, expires_at) values ($1, $2, $3, $4, $5, $6) returning id::int",
      [sellerId, role, digest, by.memberId, at, expiresAt])).rows[0]!.id;
    await appendAudit(tx, { actor: by.actor, action: "team.invited", entityType: "invite", entityId: id, payload: { role }, at });
    return { id, expiresAt };
  });
}

export async function cancelInvite(db: Db, sellerId: number, id: number, actor: string, at: Date) {
  await db.transaction(async (tx) => {
    const r = await tx.query(`update invites set cancelled_at = $2 where seller_id = $1 and id = $3 and ${OPEN} returning id`, [sellerId, at, id]);
    if (!r.rows.length) throw new NotFoundError("This invite is no longer open.");
    await appendAudit(tx, { actor, action: "team.invite_cancelled", entityType: "invite", entityId: id, payload: {}, at });
  });
}

/** Null for a code that is wrong, used, expired, cancelled or for another business. The caller gives one answer for all. */
export async function joinWithInvite(
  db: Db, code: string, digest: string, person: { name: string; phone: string; pin: string }, at: Date,
): Promise<{ sellerId: number; member: Member } | null> {
  const pinHash = hashPin(person.pin); // before looking, so a wrong code takes as long as a right one
  return db.transaction(async (tx) => {
    // In turn with other team changes, so an invite ended by a recovery cannot be used while that recovery is saving.
    await tx.query("select 1 from sellers where code = $1 for update", [code]);
    const invite = (await tx.query<{ id: number; seller: number; role: Role }>(
      `select v.id::int, v.seller_id::int as seller, v.role from invites v join sellers s on s.id = v.seller_id
        where s.code = $1 and s.owner_pin_hash is not null and v.code_digest = $3 and v.${OPEN} for update of v`, [code, at, digest])).rows[0];
    if (!invite) return null;
    // From here the person holds a real invite, so these mistakes can be named. The invite stays usable.
    checkNewPin(person.pin);
    const id = (await tx.query<{ id: number }>(
      `insert into members (seller_id, name, phone, role, pin_hash, must_change_pin, created_at, last_sign_in_at) values ($1, $2, $3, $4, $5, false, $6, $6)
       on conflict (seller_id, phone) where removed_at is null do nothing returning id::int`,
      [invite.seller, person.name, person.phone, invite.role, pinHash, at])).rows[0]?.id;
    if (!id) throw new RuleError("This mobile number already belongs to someone in the team. Sign in instead, or use another number.");
    await tx.query("update invites set used_at = $2, member_id = $3 where id = $1", [invite.id, at, id]);
    await appendAudit(tx, { actor: `member:${id} ${person.name}`, action: "team.joined", entityType: "member", entityId: id, payload: { invite: invite.id, role: invite.role }, at });
    return { sellerId: invite.seller, member: (await getMember(tx, invite.seller, id))! };
  });
}
