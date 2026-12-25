/** M49: the people in a business. Every change is audited under the name of the person who made it. */
import type { Role } from "@rinmukti/core";
import { checkNewPin } from "./accounts";
import { appendAudit } from "./audit";
import type { Db } from "./client";
import { NotFoundError, RuleError } from "./errors";
import { hashPin, verifyPin } from "./pin";

export interface Member {
  id: number;
  name: string;
  phone: string;
  role: Role;
  mustChangePin: boolean;
  sessionVersion: number;
  lastSignInAt: Date | null;
}
const FIELDS = `id::int, name, phone, role, must_change_pin as "mustChangePin", session_version as "sessionVersion", last_sign_in_at as "lastSignInAt"`;

export async function getMember(db: Db, sellerId: number, id: number): Promise<Member | null> {
  return (await db.query<Member>(`select ${FIELDS} from members where seller_id = $1 and id = $2 and removed_at is null`, [sellerId, id])).rows[0] ?? null;
}

export async function listTeam(db: Db, sellerId: number) {
  return (await db.query<Member>(`select ${FIELDS} from members where seller_id = $1 and removed_at is null order by id`, [sellerId])).rows
    .map(({ sessionVersion: _, ...m }) => m);
}

/** Same work whether or not the business, the number or the PIN is right, so timing reveals nothing. */
export async function memberLogin(db: Db, code: string, phone: string | null, pin: string, at: Date): Promise<{ sellerId: number; member: Member } | null> {
  const row = (await db.query<Member & { sellerId: number; hash: string }>(
    `select m.id::int, m.name, m.phone, m.role, m.must_change_pin as "mustChangePin", m.session_version as "sessionVersion", m.last_sign_in_at as "lastSignInAt",
            m.seller_id::int as "sellerId", m.pin_hash as hash
       from members m join sellers s on s.id = m.seller_id where s.code = $1 and m.phone = $2 and m.removed_at is null and s.owner_pin_hash is not null`,
    [code.trim().toUpperCase(), phone])).rows[0];
  const ok = verifyPin(pin, row?.hash ?? null);
  if (!row || !ok) return null;
  await db.query("update members set last_sign_in_at = $2 where id = $1", [row.id, at]);
  const { sellerId, hash: _, ...member } = row;
  return { sellerId, member };
}

export async function addMember(db: Db, sellerId: number, m: { name: string; phone: string; role: Role; pin: string }, actor: string, at: Date): Promise<number> {
  checkNewPin(m.pin);
  return db.transaction(async (tx) => {
    const row = (await tx.query<{ id: number }>(
      `insert into members (seller_id, name, phone, role, pin_hash, created_at) values ($1, $2, $3, $4, $5, $6)
       on conflict (seller_id, phone) where removed_at is null do nothing returning id::int`,
      [sellerId, m.name, m.phone, m.role, hashPin(m.pin), at])).rows[0];
    if (!row) throw new RuleError("Someone in your team already uses this mobile number.");
    await appendAudit(tx, { actor, action: "team.added", entityType: "member", entityId: row.id, payload: { name: m.name, role: m.role }, at });
    return row.id;
  });
}

/** Runs a change on one person of this business, locked, and ends their sign-ins so it counts from their next request. */
async function change(db: Db, sellerId: number, id: number, sql: string, params: unknown[], audit: { actor: string; action: string; payload: (m: Member) => unknown; at: Date }) {
  await db.transaction(async (tx) => {
    const m = (await tx.query<Member>(`select ${FIELDS} from members where seller_id = $1 and id = $2 and removed_at is null for update`, [sellerId, id])).rows[0];
    if (!m) throw new NotFoundError("No such person in your team");
    await tx.query(`update members set session_version = session_version + 1, ${sql} where id = $1`, [id, ...params]);
    await tx.query(
      `update invites v set cancelled_at = $2 where v.created_by = $1 and v.used_at is null and v.cancelled_at is null
         and not exists (select 1 from members m where m.id = $1 and m.role = 'OWNER' and m.removed_at is null)`, [id, audit.at]);
    await appendAudit(tx, { actor: audit.actor, action: audit.action, entityType: "member", entityId: id, payload: audit.payload(m), at: audit.at });
  });
}

export const setMemberRole = (db: Db, sellerId: number, id: number, role: Role, actor: string, at: Date) =>
  change(db, sellerId, id, "role = $2", [role], { actor, action: "team.role", payload: (m) => ({ name: m.name, from: m.role, to: role }), at });

export const removeMember = (db: Db, sellerId: number, id: number, actor: string, at: Date) =>
  change(db, sellerId, id, "removed_at = $2", [at], { actor, action: "team.removed", payload: (m) => ({ name: m.name, role: m.role }), at });

/** The owner sets a starter PIN for someone who forgot theirs. They choose their own at the next sign-in. */
export async function resetMemberPin(db: Db, sellerId: number, id: number, pin: string, actor: string, at: Date) {
  checkNewPin(pin);
  await change(db, sellerId, id, "pin_hash = $2, must_change_pin = true", [hashPin(pin)], { actor, action: "team.pin_reset", payload: (m) => ({ name: m.name }), at });
}

/** A person changes their own PIN. False when the current one is wrong. Their other sign-ins end. */
export async function changeOwnPin(db: Db, sellerId: number, id: number, current: string, next: string, actor: string, at: Date): Promise<boolean> {
  checkNewPin(next);
  const hash = (await db.query<{ hash: string }>("select pin_hash as hash from members where seller_id = $1 and id = $2 and removed_at is null", [sellerId, id])).rows[0]?.hash;
  if (!hash || !verifyPin(current, hash)) return false;
  if (current === next) throw new RuleError("Choose a different PIN from the one you were given.");
  await change(db, sellerId, id, "pin_hash = $2, must_change_pin = false", [hashPin(next)], { actor, action: "team.own_pin", payload: () => ({}), at });
  return true;
}
