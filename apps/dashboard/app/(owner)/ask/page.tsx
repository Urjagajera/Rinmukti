import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getLabels } from "@/lib/lang";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import type { AskChat, AskMessage } from "../../../../../packages/db/src/askChats";
import Assistant from "./Assistant";

type Asked = { chatId: number } | { error: string };

async function ask(question: string, chatId?: number, retry?: { messageId: number; suggestId: string }): Promise<Asked> {
  "use server";
  const { lang, t } = await getLabels();
  const r = await ownerPost<{ chatId: number }>("/api/owner/ask", { question, chatId, lang, ...retry });
  if (!r.ok) return { error: r.message ?? t("I couldn’t load your records. Please try again.") };
  revalidatePath("/ask");
  return { chatId: r.data!.chatId };
}

async function remove(chatId: number) {
  "use server";
  await ownerPost(`/api/owner/ask/chats/${Number(chatId)}/delete`, {});
  revalidatePath("/ask");
  redirect("/ask");
}

export default async function AskPage({ searchParams }: { searchParams: Promise<{ chat?: string }> }) {
  const { chat } = await searchParams;
  const id = /^\d{1,15}$/.test(chat ?? "") ? Number(chat) : undefined;
  const [{ chats, voice }, open] = await Promise.all([
    ownerGet<{ chats: AskChat[]; voice: boolean }>("/api/owner/ask/chats"),
    id ? ownerGet<{ messages: AskMessage[] }>(`/api/owner/ask/chats/${id}`) : { messages: [] },
  ]);
  return <Assistant key={id ?? "new"} chats={chats} voice={voice} chatId={id} messages={open.messages} ask={ask} remove={remove} />;
}
