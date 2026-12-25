"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getLabels } from "@/lib/lang";
import { ownerPost } from "@/lib/ownerApi";

export type BillState = { error?: string; values?: Record<string, string> };
const text = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();

export async function addBill(_: BillState, fd: FormData): Promise<BillState> {
  const values = Object.fromEntries(["buyerCode", "newName", "newPhone", "number", "invoiceDate", "dueDate", "amount", "received"].map((k) => [k, text(fd, k)]));
  const r = await ownerPost<{ id: number }>("/api/owner/bills", {
    submission: text(fd, "submission"), number: values.number, invoiceDate: values.invoiceDate, amount: values.amount, received: values.received,
    dueDate: values.dueDate || undefined,
    ...(values.buyerCode === "+" || !values.buyerCode ? { newBuyer: { name: values.newName, phone: values.newPhone || undefined } } : { buyerCode: values.buyerCode }),
  });
  if (!r.ok || !r.data) return { error: r.message ?? (await getLabels()).say("Check the buyer, bill number, dates and amounts."), values };
  revalidatePath("/", "layout");
  redirect(`/receivables/${r.data.id}?saved=new`);
}

export type PaymentState = BillState & { question?: string };

export async function addPayment(id: number, _: PaymentState, fd: FormData): Promise<PaymentState> {
  const values = Object.fromEntries(["method", "amount", "paidOn", "reference", "note"].map((k) => [k, text(fd, k)]));
  const r = await ownerPost<{ id?: number; question?: string }>(`/api/owner/bills/${id}/payments`, {
    ...values, submission: text(fd, "submission"), received: fd.get("received") === "on", separate: fd.get("separate") === "on",
  });
  if (!r.ok || !r.data) return { error: r.message ?? (await getLabels()).say("Check the amount and the date."), values };
  if (r.data.question) return { question: (await getLabels()).say(r.data.question), values };
  revalidatePath("/", "layout");
  redirect(`/receivables/${id}?saved=payment`);
}

export async function undoPayment(id: number, receipt: number, _: BillState, fd: FormData): Promise<BillState> {
  const reason = text(fd, "reason");
  const r = await ownerPost(`/api/owner/payments/${receipt}/undo`, { reason });
  if (!r.ok) return { error: r.message ?? (await getLabels()).say("The payment could not be undone."), values: { reason } };
  revalidatePath("/", "layout");
  redirect(`/receivables/${id}?saved=undone`);
}

export async function changeBill(id: number, _: BillState, fd: FormData): Promise<BillState> {
  const values = Object.fromEntries(["invoiceDate", "dueDate", "amount", "reason"].map((k) => [k, text(fd, k)]));
  const r = await ownerPost<{ changed: boolean }>(`/api/owner/bills/${id}/correct`, values);
  if (!r.ok || !r.data) return { error: r.message ?? (await getLabels()).say("Check the dates and the amount."), values };
  if (!r.data.changed) return { error: (await getLabels()).say("Nothing was changed."), values };
  revalidatePath("/", "layout");
  redirect(`/receivables/${id}?saved=changed`);
}
