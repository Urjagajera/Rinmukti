/** Reads a seller's settings: defaults in code <- app_settings (all sellers) <- seller_settings (this seller). */
import { SETTING_KEYS, resolveSellerSettings, type SellerSettings, type SettingSection } from "@rinmukti/core";
import type { Db } from "./client";

export const SECTIONS = Object.keys(SETTING_KEYS) as SettingSection[];
const sectionOf = (key: string) => SECTIONS.find((s) => SETTING_KEYS[s] === key);

export async function loadSellerSettings(db: Db, sellerId: number | null): Promise<SellerSettings> {
  const keys = Object.values(SETTING_KEYS);
  const global = (await db.query<{ key: string; value: unknown }>(
    "select key, value from app_settings where key = any($1)",
    [keys],
  )).rows;
  const own = sellerId === null ? [] : (await db.query<{ key: string; value: unknown }>(
    "select key, value from seller_settings where seller_id = $1",
    [sellerId],
  )).rows;
  const layers: Partial<Record<SettingSection, unknown[]>> = {};
  for (const r of [...global, ...own]) {
    const s = sectionOf(r.key);
    if (s) (layers[s] ??= []).push(typeof r.value === "string" ? JSON.parse(r.value) : r.value);
  }
  return resolveSellerSettings(layers);
}
