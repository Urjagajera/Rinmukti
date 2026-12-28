"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getLabels } from "@/lib/lang";
import { ownerPost } from "@/lib/ownerApi";

export interface ProofState { error?: string; question?: string; values?: Record<string, string> }
const FIELDS = ["method", "amount", "paidOn", "reference", "answer"];

export async function answerProof(id: number, accept: boolean, _: ProofState, fd: FormData): Promise<ProofState> {
  const values = Object.fromEntries(FIELDS.map((k) => [k, String(fd.get(k) ?? "")]));
  const { answer, ...payment } = values;
  const r = await ownerPost<{ question?: string }>(`/api/owner/payment-proofs/${Number(id)}/${accept ? "verify" : "refuse"}`,
    accept ? { ...payment, received: fd.get("received") === "on", separate: fd.get("separate") === "on" } : { answer });
  const { say } = await getLabels();
  if (!r.ok) return { error: say(r.message ?? "Check the amount and the date."), values };
  if (r.data?.question) return { question: say(r.data.question), values };
  revalidatePath("/", "layout");
  redirect(`/activity?proof=${accept ? "verified" : "refused"}`);
}
