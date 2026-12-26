"use server";
import { cookies } from "next/headers";
import { getLabels } from "./lang";
import { OWNER_COOKIE, ownerPost } from "./ownerApi";

/** The error to show, or null. */
export async function saveAlerts(input: { endpoint: string; from: number; to: number }): Promise<string | null> {
  const r = await ownerPost("/api/owner/me/alerts", input);
  const { t } = await getLabels();
  return r.ok ? null : r.message ?? t("This browser's alerts are not supported.");
}
export async function stopAlerts() { await ownerPost("/api/owner/me/alerts/stop", {}); }

/** Whether alerts go on for this person on this browser. Null when that could not be found out. */
export async function keepAlerts(endpoint: string): Promise<boolean | null> {
  if (!(await cookies()).has(OWNER_COOKIE)) return null;
  const r = await ownerPost<{ on: boolean }>("/api/owner/me/alerts/keep", { endpoint });
  return r.ok && r.data ? r.data.on : null;
}
