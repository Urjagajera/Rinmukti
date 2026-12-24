import { ownerPost } from "@/lib/ownerApi";
import type { Answer } from "../../../../../packages/core/src/ask";
import Assistant from "./Assistant";

async function ask(question: string, suggestId?: string) {
  "use server";
  if (typeof question !== "string" || !question.trim() || question.length > 240) return null;
  const response = await ownerPost<Answer>("/api/owner/ask", { question, suggestId });
  return response.ok ? (response.data ?? null) : null;
}
export default function AskPage() {
  return <Assistant ask={ask} />;
}
