/**
 * A seller's settings: defaults in code <- app_settings (all sellers) <- seller_settings (this seller).
 * Saving checks the values strictly, audits the change, then rescores and replans the seller's
 * open invoices so the new rules apply straight away.
 */
import { SETTING_KEYS, istDate, sellerSettingsInput, type SellerSettings, type SellerSettingsInput, type SettingSection } from "@rinmukti/core";
import type { Db } from "./client";
import { appendAudit } from "./audit";
import { RuleError } from "./errors";
import { scoreOpenInvoices } from "./invoices";
import { loadSellerSettings, SECTIONS } from "./loadSettings";

export { loadSellerSettings, SECTIONS } from "./loadSettings";

export interface SaveSettingsResult {
  settings: SellerSettings;
  changed: SettingSection[];
  rescored: number;
}

/**
 * Saves the sections the owner sent (each section is replaced as a whole). Values are checked
 * strictly: a mistake throws RuleError with the reason instead of being ignored.
 */
export async function saveSellerSettings(
  db: Db,
  sellerId: number,
  input: unknown,
  actor: string,
  at = new Date(),
): Promise<SaveSettingsResult> {
  const parsed = sellerSettingsInput.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    const where = issue.path.join(".");
    throw new RuleError(where ? `${where}: ${issue.message}` : issue.message);
  }
  return db.transaction((tx) => saveSettingsIn(tx, sellerId, parsed.data, actor, at));
}

/** The same inside the caller's transaction, for values already checked. Open bills are scored again even with nothing to save. */
export async function saveSettingsIn(tx: Db, sellerId: number, data: SellerSettingsInput, actor: string, at: Date): Promise<SaveSettingsResult> {
    const before = await loadSellerSettings(tx, sellerId);
    const changed: SettingSection[] = [];
    for (const s of SECTIONS) {
      const value = data[s];
      if (value === undefined) continue;
      // latePay: the owner edits bands, grace and floor; weights stay as they were.
      const stored = s === "latePay" ? { ...before.latePay, ...value } : value;
      await tx.query(
        `insert into seller_settings (seller_id, key, value, updated_at, updated_by) values ($1, $2, $3, $4, $5)
         on conflict (seller_id, key) do update set value = excluded.value, updated_at = excluded.updated_at,
           updated_by = excluded.updated_by`,
        [sellerId, SETTING_KEYS[s], JSON.stringify(stored), at.toISOString(), actor],
      );
      changed.push(s);
    }
    const settings = await loadSellerSettings(tx, sellerId);
    if (changed.length) await appendAudit(tx, {
      actor,
      action: "settings.update",
      entityType: "seller",
      entityId: sellerId,
      payload: Object.fromEntries(changed.map((s) => [s, { before: before[s], after: settings[s] }])),
      at,
    });
    const rescored = await scoreOpenInvoices(tx, sellerId, istDate(at));
    return { settings, changed, rescored };
}
