/** M51: business setup. Previewing saves nothing. Approving saves the answers and rules together and lets reminders start. */
import { DEFAULT_REMINDER_SCHEDULE, proposeRules, type SetupAnswers } from "@rinmukti/core";
import { appendAudit } from "./audit";
import type { Db } from "./client";
import { NotFoundError, RuleError } from "./errors";
import { loadSellerSettings } from "./loadSettings";
import { saveSettingsIn } from "./settings";

interface Business { udyam: boolean; size: string; isTrader: boolean; approvedAt: Date | null; answers: SetupAnswers | string | null }

async function readBusiness(db: Db, sellerId: number, lock = false) {
  const b = (await db.query<Business>(
    `select udyam_number is not null as udyam, enterprise_size::text as size, is_trader as "isTrader", rules_approved_at as "approvedAt", setup_answers as answers
       from sellers where id = $1${lock ? " for update" : ""}`, [sellerId])).rows[0];
  if (!b) throw new NotFoundError("No such business");
  return { ...b, answers: (typeof b.answers === "string" ? JSON.parse(b.answers) : b.answers ?? {}) as SetupAnswers };
}

export async function getSetup(db: Db, sellerId: number) {
  const { approvedAt, answers, ...business } = await readBusiness(db, sellerId);
  return { approved: approvedAt !== null, answers, business };
}

/** True once the owner has approved the rules. Nothing goes to a buyer before that. */
export async function rulesApproved(db: Db, sellerId: number): Promise<boolean> {
  return (await db.query("select 1 from sellers where id = $1 and rules_approved_at is not null", [sellerId])).rows.length > 0;
}

const propose = async (db: Db, sellerId: number, answers: SetupAnswers, business: Business | Awaited<ReturnType<typeof readBusiness>>) =>
  proposeRules(answers, await loadSellerSettings(db, sellerId), DEFAULT_REMINDER_SCHEDULE, business);

export async function previewSetup(db: Db, sellerId: number, answers: SetupAnswers) {
  const { rules, legal } = await propose(db, sellerId, answers, await readBusiness(db, sellerId));
  return { rules, legal };
}

export async function approveSetup(db: Db, sellerId: number, answers: SetupAnswers, actor: string, at: Date) {
  return db.transaction(async (tx) => {
    const before = await readBusiness(tx, sellerId, true);
    const { settings, rules, business } = await propose(tx, sellerId, answers, before);
    if (answers.udyamNumber) {
      const taken = await tx.query("select 1 from sellers where udyam_number = $1 and id <> $2", [answers.udyamNumber, sellerId]);
      if (taken.rows.length) throw new RuleError("A business with this Udyam number is already registered.");
    }
    await tx.query(
      `update sellers set udyam_number = coalesce($2, udyam_number), enterprise_size = $3::enterprise_size, is_trader = $4,
         setup_answers = $5, rules_approved_at = coalesce(rules_approved_at, $6) where id = $1`,
      [sellerId, answers.udyamNumber ?? null, business.size, business.isTrader, JSON.stringify({ ...before.answers, ...answers }), at],
    );
    await appendAudit(tx, {
      actor, action: "setup.approved", entityType: "seller", entityId: sellerId, at,
      payload: { first: before.approvedAt === null, size: business.size, isTrader: business.isTrader, udyamAdded: Boolean(answers.udyamNumber), sections: Object.keys(settings) },
    });
    // Also rescores every open bill, so a change of size or activity adds or removes legal notices at once.
    await saveSettingsIn(tx, sellerId, settings, actor, at);
    return { rules };
  });
}
