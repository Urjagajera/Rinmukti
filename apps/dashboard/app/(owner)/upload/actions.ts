"use server";

import type { ScanDraft, CheckedScan } from "../../../../../packages/core/src/scan";
import { revalidatePath } from "next/cache";
import { maxUploadMb } from "@/lib/limits";
import { getLabels } from "@/lib/lang";
import { ownerPost } from "@/lib/ownerApi";
import type { ImportCheck, ImportResult } from "@/lib/ownerTypes";

type Answer<T> = { data?: T; error?: string };

async function send<T>(path: string, fd: FormData): Promise<Answer<T>> {
  const { say } = await getLabels();
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: say("Choose a file first.") };
  const mb = maxUploadMb();
  if (file.size > mb * 1_000_000)
    return { error: say(`The file is over ${mb} MB. Export a shorter period and upload each part.`) };
  const choice = fd.get("choice");
  const r = await ownerPost<T>(path, {
    fileName: file.name.slice(0, 200),
    data: Buffer.from(await file.arrayBuffer()).toString("base64"),
    ...(typeof choice === "string" ? (JSON.parse(choice) as object) : {}),
  });
  return r.ok && r.data ? { data: r.data } : { error: r.message ?? say("The file could not be read.") };
}

/** Reads the file and says what an import would do. Saves nothing. */
export async function checkFile(fd: FormData): Promise<Answer<ImportCheck>> {
  return send<ImportCheck>("/api/owner/invoices/preview", fd);
}

export async function importFile(fd: FormData): Promise<Answer<ImportResult>> {
  const r = await send<ImportResult>("/api/owner/invoices/import", fd);
  if (r.data) revalidatePath("/", "layout");
  return r;
}

export async function scanFile(fd: FormData): Promise<Answer<ScanDraft>> {
  return send<ScanDraft>("/api/owner/invoices/scan", fd);
}

type Review = { check: CheckedScan; approval: string } | { saved: CheckedScan };
export async function reviewFile(fd: FormData): Promise<Answer<Review>> {
  const ticket = fd.get("ticket");
  const confirm = fd.get("confirm") === "true";
  fd.delete("ticket");
  fd.delete("confirm");
  const values = Object.fromEntries(fd);
  const r = await ownerPost<Review>("/api/owner/invoices/scan/review", { ticket, values, confirm });
  if (!r.ok || !r.data)
    return { error: r.message ?? (await getLabels()).say("Check the fields. Enter positive amounts with at most two decimal places.") };
  if ("saved" in r.data) revalidatePath("/", "layout");
  return { data: r.data };
}
