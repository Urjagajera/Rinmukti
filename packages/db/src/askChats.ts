/** M87: chats with Ask Rinmukti. Each belongs to one person of one business, who can delete it for good. */
import type { Answer } from "@rinmukti/core";
import type { Db } from "./client";
import { NotFoundError, RuleError } from "./errors";

export interface Asker { sellerId: number; memberId: number }
export interface AskChat { id: number; title: string; updatedAt: string }
export interface AskMessage { id: number; question: string; answer: Answer; askedAt: string }

const SHOWN = 50;
const MAX_MESSAGES = 100;

export async function listAskChats(db: Db, who: Asker): Promise<AskChat[]> {
  return (await db.query<{ id: number; title: string; at: Date }>(
    `select id::int, title, updated_at as at from ask_chats where seller_id = $1 and member_id = $2 order by updated_at desc, id desc limit ${SHOWN}`, [who.sellerId, who.memberId])).rows
    .map(({ at, ...c }) => ({ ...c, updatedAt: new Date(at).toISOString() }));
}

async function own(db: Db, who: Asker, id: number, lock = "") {
  const c = (await db.query("select id from ask_chats where id = $1 and seller_id = $2 and member_id = $3" + lock, [id, who.sellerId, who.memberId])).rows[0];
  if (!c) throw new NotFoundError("This chat was deleted.");
}

export async function readAskChat(db: Db, who: Asker, id: number): Promise<AskMessage[]> {
  await own(db, who, id);
  return (await db.query<{ id: number; question: string; answer: Answer; at: Date }>("select id::int, question, answer, asked_at as at from ask_messages where chat_id = $1 order by id", [id])).rows
    .map(({ at, ...m }) => ({ ...m, askedAt: new Date(at).toISOString() }));
}

/** Adds to a chat, or starts one named after its first question. `messageId` replaces an answer, when AI found what was meant. */
export async function saveAsk(db: Db, who: Asker, q: { question: string; answer: Answer; chatId?: number; messageId?: number }, at: Date): Promise<{ chatId: number; messageId: number }> {
  return db.transaction(async (tx) => {
    let chatId = q.chatId;
    if (chatId) await own(tx, who, chatId, " for update");
    else chatId = (await tx.query<{ id: number }>(
      "insert into ask_chats (seller_id, member_id, title, created_at, updated_at) values ($1, $2, $3, $4, $4) returning id::int", [who.sellerId, who.memberId, q.question, at])).rows[0]!.id;
    const answer = JSON.stringify(q.answer);
    if (q.messageId) {
      const r = await tx.query("update ask_messages set answer = $3 where id = $1 and chat_id = $2 and question = $4 returning id", [q.messageId, chatId, answer, q.question]);
      if (!r.rows.length) throw new NotFoundError("This chat was deleted.");
      return { chatId, messageId: q.messageId };
    }
    const n = (await tx.query<{ n: number }>("select count(*)::int as n from ask_messages where chat_id = $1", [chatId])).rows[0]!.n;
    if (n >= MAX_MESSAGES) throw new RuleError("This chat is full. Start a new one.");
    const messageId = (await tx.query<{ id: number }>("insert into ask_messages (chat_id, question, answer, asked_at) values ($1, $2, $3, $4) returning id::int", [chatId, q.question, answer, at])).rows[0]!.id;
    await tx.query("update ask_chats set updated_at = $2 where id = $1", [chatId, at]);
    return { chatId, messageId };
  });
}

/** Gone at once, with its answers. Nothing about it goes in the change history, because it changed no record. */
export async function deleteAskChat(db: Db, who: Asker, id: number) {
  await db.query("delete from ask_chats where id = $1 and seller_id = $2 and member_id = $3", [id, who.sellerId, who.memberId]);
}
