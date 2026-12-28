/** M49: the people in a business. Every change is audited under the name of the person who made it. */
import type { Role } from "@rinmukti/core";
import { checkNewPin } from "./accounts";
import { appendAudit } from "./audit";
import { holdBooks } from "./books";
import { endCodesMadeBy } from "./buyerAccess";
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
  tourRole: string | null;
}
const FIELDS = `id::int, name, phone, role, must_change_pin as "mustChangePin", session_version as "sessionVersion", last_sign_in_at as "lastSignInAt", tour_role as "tourRole"`;

/** Who asked for a team change, with the session they asked from. memberId 0 is the owner who registered. */
export interface By { actor: string; memberId: number; version: number; signIn: string }

/**
 * Team changes of one business run one at a time, and only while the person asking is still signed in. Without this, a
 * request that was let in just before a recovery, a removal or a new role could still finish after it.
 */
export async function lockTeam(tx: Db, sellerId: number, by: By) {
  const seller = (await tx.query<{ v: number }>("select session_version as v from sellers where id = $1 for update", [sellerId])).rows[0];
  const version = by.memberId ? (await getMember(tx, sellerId, by.memberId))?.sessionVersion : seller?.v;
  const here = await tx.query("select 1 from sign_ins where id = $1 and seller_id = $2 and member_id = $3 and ended_at is null for update", [by.signIn, sellerId, by.memberId]);
  if (version !== by.version || !here.rows.length) throw new RuleError("You have been signed out. Sign in again.");
}

export async function getMember(db: Db, sellerId: number, id: number): Promise<Member | null> {
  return (await db.query<Member>(`select ${FIELDS} from members where seller_id = $1 and id = $2 and removed_at is null`, [sellerId, id])).rows[0] ?? null;
}

export async function listTeam(db: Db, sellerId: number) {
  return (await db.query<Member & { needsPin: boolean }>(`select ${FIELDS}, pin_hash = '' as "needsPin" from members where seller_id = $1 and removed_at is null order by id`, [sellerId])).rows
    .map(({ sessionVersion: _, tourRole: __, ...m }) => m);
}

/** Same work whether or not the business, the number or the PIN is right, so timing reveals nothing. */
export async function memberLogin(db: Db, code: string, phone: string | null, pin: string, at: Date): Promise<{ sellerId: number; member: Member } | null> {
  const row = (await db.query<Member & { sellerId: number; hash: string }>(
    `select m.id::int, m.name, m.phone, m.role, m.must_change_pin as "mustChangePin", m.session_version as "sessionVersion", m.last_sign_in_at as "lastSignInAt", m.tour_role as "tourRole",
            m.seller_id::int as "sellerId", m.pin_hash as hash
       from members m join sellers s on s.id = m.seller_id where s.code = $1 and m.phone = $2 and m.removed_at is null and s.owner_pin_hash is not null`,
    [code.trim().toUpperCase(), phone])).rows[0];
  const ok = verifyPin(pin, row?.hash ?? null);
  if (!row || !ok) return null;
  await db.query("update members set last_sign_in_at = $2 where id = $1", [row.id, at]);
  const { sellerId, hash: _, ...member } = row;
  return { sellerId, member };
}

/** Finished or skipped: either way it is not shown again by itself. memberId 0 is the owner who registered. */
export async function finishTour(db: Db, sellerId: number, memberId: number, role: Role) {
  if (memberId) await db.query("update members set tour_role = $3 where seller_id = $1 and id = $2", [sellerId, memberId, role]);
  else await db.query("update sellers set owner_tour_role = $2 where id = $1", [sellerId, role]);
}

export async function addMember(db: Db, sellerId: number, m: { name: string; phone: string; role: Role; pin: string }, by: By, at: Date): Promise<number> {
  checkNewPin(m.pin);
  return db.transaction(async (tx) => {
    await lockTeam(tx, sellerId, by);
    const row = (await tx.query<{ id: number }>(
      `insert into members (seller_id, name, phone, role, pin_hash, created_at) values ($1, $2, $3, $4, $5, $6)
       on conflict (seller_id, phone) where removed_at is null do nothing returning id::int`,
      [sellerId, m.name, m.phone, m.role, hashPin(m.pin), at])).rows[0];
    if (!row) throw new RuleError("Someone in your team already uses this mobile number.");
    await appendAudit(tx, { actor: by.actor, action: "team.added", entityType: "member", entityId: row.id, payload: { name: m.name, role: m.role }, at });
    return row.id;
  });
}

/** Runs a change on one person of this business, locked, and ends their sign-ins, open invites and buyer codes, so it counts from their next request. */
async function change(db: Db, sellerId: number, id: number, sql: string, params: unknown[], audit: { by: By; action: string; payload: (m: Member) => unknown; at: Date }) {
  await db.transaction(async (tx) => {
    await lockTeam(tx, sellerId, audit.by);
    const m = (await tx.query<Member>(`select ${FIELDS} from members where seller_id = $1 and id = $2 and removed_at is null for update`, [sellerId, id])).rows[0];
    if (!m) throw new NotFoundError("No such person in your team");
    await tx.query(`update members set session_version = session_version + 1, ${sql} where id = $1`, [id, ...params]);
    await tx.query(
      `update invites set cancelled_at = $2 where created_by = $1 and used_at is null and cancelled_at is null`, [id, audit.at]);
    await endCodesMadeBy(tx, sellerId, id, audit.at);
    if (m.role === "OWNER") await holdBooks(tx, sellerId, audit.at);
    await appendAudit(tx, { actor: audit.by.actor, action: audit.action, entityType: "member", entityId: id, payload: audit.payload(m), at: audit.at });
  });
}

export const setMemberRole = (db: Db, sellerId: number, id: number, role: Role, by: By, at: Date) =>
  change(db, sellerId, id, "role = $2", [role], { by, action: "team.role", payload: (m) => ({ name: m.name, from: m.role, to: role }), at });

export async function removeMember(db: Db, sellerId: number, id: number, by: By, at: Date) {
  await change(db, sellerId, id, "removed_at = $2", [at], { by, action: "team.removed", payload: (m) => ({ name: m.name, role: m.role }), at });
  await db.query("delete from ask_chats where seller_id = $1 and member_id = $2", [sellerId, id]); // nobody else may read them
}

/** The owner sets a starter PIN for someone who forgot theirs. They choose their own at the next sign-in. */
export async function resetMemberPin(db: Db, sellerId: number, id: number, pin: string, by: By, at: Date) {
  checkNewPin(pin);
  await change(db, sellerId, id, "pin_hash = $2, must_change_pin = true", [hashPin(pin)], { by, action: "team.pin_reset", payload: (m) => ({ name: m.name }), at });
}

/**
 * The owner who registered changes the business PIN. Their other devices are signed out; the team is not touched.
 * Whoever knew the old PIN could have made a recovery code or invited someone, so those end too.
 */
export async function changeOwnerPin(db: Db, sellerId: number, current: string, next: string, by: By, at: Date): Promise<boolean> {
  checkNewPin(next);
  const hash = (await db.query<{ hash: string | null }>("select owner_pin_hash as hash from sellers where id = $1", [sellerId])).rows[0]?.hash ?? null;
  if (!verifyPin(current, hash)) return false;
  if (current === next) throw new RuleError("Choose a PIN different from the current one.");
  await db.transaction(async (tx) => {
    await lockTeam(tx, sellerId, by);
    await tx.query("update sellers set owner_pin_hash = $2, recovery_hash = null, session_version = session_version + 1 where id = $1", [sellerId, hashPin(next)]);
    const invites = await tx.query("update invites set cancelled_at = $2 where seller_id = $1 and created_by = 0 and used_at is null and cancelled_at is null returning id", [sellerId, at]);
    await endCodesMadeBy(tx, sellerId, 0, at);
    await holdBooks(tx, sellerId, at);
    await appendAudit(tx, { actor: by.actor, action: "owner.own_pin", entityType: "seller", entityId: sellerId, payload: { invitesEnded: invites.rows.length }, at });
  });
  return true;
}

/** A person changes their own PIN. False when the current one is wrong. Their other sign-ins end. */
export async function changeOwnPin(db: Db, sellerId: number, id: number, current: string, next: string, by: By, at: Date): Promise<boolean> {
  checkNewPin(next);
  const hash = (await db.query<{ hash: string }>("select pin_hash as hash from members where seller_id = $1 and id = $2 and removed_at is null", [sellerId, id])).rows[0]?.hash;
  if (!hash || !verifyPin(current, hash)) return false;
  if (current === next) throw new RuleError("Choose a PIN different from the current one.");
  await change(db, sellerId, id, "pin_hash = $2, must_change_pin = false", [hashPin(next)], { by, action: "team.own_pin", payload: () => ({}), at });
  return true;
}
