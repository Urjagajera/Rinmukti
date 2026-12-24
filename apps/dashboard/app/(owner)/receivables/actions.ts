"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ownerPost } from "@/lib/ownerApi";

export type BillState = { error?: string; values?: Record<string, string> };
const text = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();

export async function addBill(_: BillState, fd: FormData): Promise<BillState> {
  const values = Object.fromEntries(["buyerCode", "number", "invoiceDate", "dueDate", "amount", "received"].map((k) => [k, text(fd, k)]));
  const r = await ownerPost<{ id: number }>("/api/owner/bills", { submission: text(fd, "submission"), ...values });
  if (!r.ok || !r.data) return { error: r.message ?? "Check the buyer, bill number, dates and amounts.", values };
  revalidatePath("/", "layout");
  redirect(`/receivables/${r.data.id}?saved=new`);
}

export async function changeBill(id: number, _: BillState, fd: FormData): Promise<BillState> {
  const values = Object.fromEntries(["invoiceDate", "dueDate", "amount", "reason"].map((k) => [k, text(fd, k)]));
  const r = await ownerPost<{ changed: boolean }>(`/api/owner/bills/${id}/correct`, values);
  if (!r.ok || !r.data) return { error: r.message ?? "Check the dates and the amount.", values };
  if (!r.data.changed) return { error: "Nothing was changed.", values };
  revalidatePath("/", "layout");
  redirect(`/receivables/${id}?saved=changed`);
}
