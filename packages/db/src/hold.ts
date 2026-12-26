/** M63: a database filled from a backup sends nothing until an operator says so. What went out after the backup is not in it. */
import { istDate } from "@rinmukti/core";
import { appendAudit } from "./audit";
import type { Db } from "./client";
import { RuleError } from "./errors";

export async function outreachHeld(db: Db): Promise<boolean> {
  return (await db.query("select 1 from restores where released_at is null")).rows.length > 0;
}

/** For something a person asked for: say why nothing would happen. */
export async function refuseWhileHeld(db: Db) {
  if (await outreachHeld(db)) throw new RuleError("Reminders and calls are paused while your records are checked after a recovery.");
}

/**
 * Lets reminders and calls start again. Everything that was due by today is closed, not sent: it may have gone out
 * between the backup and the failure. Later steps stay planned. False when nothing was held.
 */
export async function releaseOutreach(db: Db, by: string, at: Date) {
  return db.transaction(async (tx) => {
    const held = await tx.query<{ id: number }>("update restores set released_at = $1, released_by = $2 where released_at is null returning id::int", [at, by]);
    if (!held.rows.length) return null;
    const reminders = await tx.query("update invoice_reminders set status = 'superseded', decided_at = $2 where status = 'planned' and planned_for <= $1 returning id", [istDate(at), at]);
    const messages = await tx.query("update reminder_messages set delivery = 'unknown', delivery_note = 'restored', delivery_at = $1, next_attempt_at = null where delivery = 'sending' returning id", [at]);
    const calls = await tx.query("update voice_calls set state = 'skipped', reason = 'Records were brought back from a backup' where state = 'scheduled' returning id");
    const closed = { reminders: reminders.rows.length, messages: messages.rows.length, calls: calls.rows.length };
    await appendAudit(tx, { actor: "operator", action: "data.released", entityType: "restore", entityId: held.rows[0]!.id, payload: closed, at });
    return closed;
  });
}
