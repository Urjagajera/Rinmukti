"use server";
import { revalidatePath } from "next/cache";
import { maxUploadMb } from "@/lib/limits";
import { ownerPost } from "@/lib/ownerApi";
import type { previewStatement, recordStatement } from "../../../../../../packages/db/src/offlinePayments";

export type StatementCheck = Awaited<ReturnType<typeof previewStatement>>;
export type StatementResult = Awaited<ReturnType<typeof recordStatement>>;
type Answer<T> = { data?: T; error?: string };

async function send<T>(path: string, fd: FormData, more: object = {}): Promise<Answer<T>> {
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a file first." };
  const mb = maxUploadMb();
  if (file.size > mb * 1_000_000) return { error: `The file is over ${mb} MB. Download a shorter period.` };
  const r = await ownerPost<T>(path, { fileName: file.name.slice(0, 200), data: Buffer.from(await file.arrayBuffer()).toString("base64"), ...more });
  return r.ok && r.data ? { data: r.data } : { error: r.message ?? "The file could not be read." };
}

/** Reads the statement and suggests bills. Saves nothing. */
export async function checkStatement(fd: FormData) {
  return send<StatementCheck>("/api/owner/payments/statement/preview", fd);
}

export async function saveStatement(fd: FormData) {
  const r = await send<StatementResult>("/api/owner/payments/statement", fd, { lines: JSON.parse(String(fd.get("lines"))) });
  if (r.data?.recorded) revalidatePath("/", "layout");
  return r;
}
