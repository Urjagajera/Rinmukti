"use server";
import { ownerGet, ownerPost } from "./ownerApi";

/** Resolve destinations only after a fresh, authenticated check. */
export async function contact(id: number | string, channel: "call" | "whatsapp") {
  if (typeof id === "string") {
    if (channel !== "call" || !/^[A-Za-z0-9_-]{1,30}$/.test(id)) return null;
    const p = await ownerGet<{ canCall: boolean; buyer: { phone: string | null } }>(`/api/owner/buyers/${id}`);
    return p.canCall && p.buyer.phone ? "tel:" + p.buyer.phone : null;
  }
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const r = await ownerPost<{ url: string }>(`/api/owner/tasks/${id}/contact`, { channel });
  return r.ok ? r.data?.url ?? null : null;
}
