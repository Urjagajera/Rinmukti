/**
 * M46: registering a business, and getting back in after losing the PIN.
 *
 * Ownership check: a recovery code shown once at registration. There is no email or SMS provider, so nothing
 * weaker (a name, a phone number, a Udyam number anyone can look up) is accepted instead.
 */
import { randomInt } from "node:crypto";
import { appendAudit } from "./audit";
import { endTallyKey } from "./books";
import { endCodesMadeBy } from "./buyerAccess";
import type { Db } from "./client";
import { RuleError } from "./errors";
import { hashPin, verifyPin } from "./pin";

export interface Registration {
  code: string;
  legalName: string;
  ownerName: string;
  city: string;
  state: string;
  enterpriseSize: "MICRO" | "SMALL" | "MEDIUM";
  isTrader: boolean;
  udyamNumber?: string;
  pin: string;
}

// No 0/O or 1/I/L, so it can be copied from paper. 20 characters is about 99 bits.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
/** Groups of five, joined by dashes. Two groups are about 49 bits, four about 99. */
export const randomCode = (groups: number) =>
  Array.from({ length: groups }, () => Array.from({ length: 5 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("")).join("-");
const newRecoveryCode = () => randomCode(4);
/** How a code is compared: capitals and digits only, however it was typed. */
export const plain = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Longer than the demo PINs, because anyone on the internet can try a registered business. */
export function checkNewPin(pin: string) {
  if (!/^\d{6,8}$/.test(pin)) throw new RuleError("Choose a PIN of 6 to 8 digits.");
  const steps = new Set([...pin].slice(1).map((d, i) => Number(d) - Number(pin[i])));
  if (steps.size === 1 && [0, 1, -1].includes([...steps][0]!)) throw new RuleError("This PIN is too easy to guess. Avoid 111111 or 123456.");
}

/** Never changes a business that exists: a taken code or Udyam number is refused. */
export async function registerBusiness(db: Db, r: Registration, at: Date): Promise<{ sellerId: number; recoveryCode: string }> {
  checkNewPin(r.pin);
  const recoveryCode = newRecoveryCode();
  const code = r.code.toUpperCase();
  return db.transaction(async (tx) => {
    const row = (await tx.query<{ id: number }>(
      `insert into sellers (code, legal_name, owner_name, udyam_number, enterprise_size, is_trader, city, state, owner_pin_hash, recovery_hash, rules_approved_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, null) on conflict do nothing returning id::int`,
      [code, r.legalName, r.ownerName, r.udyamNumber?.toUpperCase() || null, r.enterpriseSize, r.isTrader, r.city, r.state,
       hashPin(r.pin), hashPin(plain(recoveryCode))],
    )).rows[0];
    if (!row) {
      const taken = await tx.query("select 1 from sellers where code = $1", [code]);
      throw new RuleError(taken.rows.length ? "This business code is taken. Choose another." : "A business with this Udyam number is already registered.");
    }
    await appendAudit(tx, { actor: `owner:${code}`, action: "business.registered", entityType: "seller", entityId: row.id, payload: { code }, at });
    return { sellerId: row.id, recoveryCode };
  });
}

/** The business behind a correct recovery code, or null. Same work either way, so timing reveals nothing. */
export async function checkRecoveryCode(db: Db, code: string, recoveryCode: string): Promise<{ sellerId: number; version: number } | null> {
  const row = (await db.query<{ id: number; recovery_hash: string | null; version: number }>(
    "select id::int, recovery_hash, session_version as version from sellers where code = $1 and owner_pin_hash is not null", [code.trim().toUpperCase()],
  )).rows[0];
  const ok = verifyPin(plain(recoveryCode), row?.recovery_hash ?? null);
  return row?.recovery_hash && ok ? { sellerId: row.id, version: row.version } : null;
}

/**
 * Sets the new PIN once per recovery link and replaces the recovery code. Whoever had the old PIN could have added people,
 * or given someone a PIN they know. So everyone is signed out, open invites end, and nobody else's PIN works until the owner
 * who registered sets a new starter PIN for them.
 */
export async function resetPin(db: Db, sellerId: number, version: number, pin: string, at: Date): Promise<{ recoveryCode: string; reviewTeam: boolean }> {
  checkNewPin(pin);
  const recoveryCode = newRecoveryCode();
  return db.transaction(async (tx) => {
    const row = (await tx.query<{ code: string }>(
      `update sellers set owner_pin_hash = $3, recovery_hash = $4, session_version = session_version + 1
        where id = $1 and session_version = $2 returning code`,
      [sellerId, version, hashPin(pin), hashPin(plain(recoveryCode))],
    )).rows[0];
    if (!row) throw new RuleError("This recovery link was already used. Start again.");
    const team = await tx.query(
      "update members set session_version = session_version + 1, pin_hash = '', must_change_pin = true where seller_id = $1 and removed_at is null returning id", [sellerId]);
    await tx.query("update invites set cancelled_at = $2 where seller_id = $1 and used_at is null and cancelled_at is null", [sellerId, at]);
    await endCodesMadeBy(tx, sellerId, null, at);
    // The account may have been in someone else's hands: nothing is read from any books until the owner has looked.
    await endTallyKey(tx, sellerId);
    await tx.query("update book_connections set paused_at = coalesce(paused_at, $2) where seller_id = $1 and source = 'zoho'", [sellerId, at]);
    await appendAudit(tx, { actor: `owner:${row.code}`, action: "owner.pin_reset", entityType: "seller", entityId: sellerId, payload: { teamPinsEnded: team.rows.length }, at });
    return { recoveryCode, reviewTeam: team.rows.length > 0 };
  });
}

export async function hasRecoveryCode(db: Db, sellerId: number): Promise<boolean> {
  return (await db.query("select 1 from sellers where id = $1 and recovery_hash is not null", [sellerId])).rows.length > 0;
}

/** A new recovery code for a signed-in owner who confirms the PIN. Null when the PIN is wrong. */
export async function replaceRecoveryCode(db: Db, sellerId: number, pin: string, at: Date): Promise<{ recoveryCode: string } | null> {
  return db.transaction(async (tx) => {
    const row = (await tx.query<{ code: string; hash: string | null }>(
      "select code, owner_pin_hash as hash from sellers where id = $1 for update", [sellerId])).rows[0];
    if (!row || !verifyPin(pin, row.hash)) return null;
    const recoveryCode = newRecoveryCode();
    await tx.query("update sellers set recovery_hash = $2 where id = $1", [sellerId, hashPin(plain(recoveryCode))]);
    await appendAudit(tx, { actor: `owner:${row.code}`, action: "owner.recovery_code", entityType: "seller", entityId: sellerId, payload: {}, at });
    return { recoveryCode };
  });
}
