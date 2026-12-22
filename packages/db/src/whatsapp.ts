import { randomBytes } from "node:crypto";
import { addDays, istDate, replies, whatsappIntent } from "@rinmukti/core";
import type { Db } from "./client";
import { appendAudit } from "./audit";
import { RuleError } from "./errors";
import { makePromiseInTransaction } from "./promises";
import { loadSellerSettings } from "./loadSettings";

type Bill = {
  id: number;
  buyer: number;
  name: string;
  code: string;
  bill: string;
  due: string;
  balance: number;
  status: string;
  consent: boolean;
  stopped: boolean;
  phone: boolean;
  lang: string;
  token: string | null;
  reserved: boolean;
};
const fields = `select i.id::int,b.id::int buyer,b.name,b.buyer_code code,i.invoice_number bill,i.due_date::text due,
 ((i.amount-i.amount_paid)*100)::float8 balance,i.status,b.whatsapp_opt_in consent,b.opted_out_at is not null stopped,
 b.phone is not null phone,b.preferred_language lang,
 exists(select 1 from installment_plans p where p.invoice_id=i.id and p.status in ('pending','active')) reserved`;
const from = ` from invoices i join buyers b on b.id=i.buyer_id and b.seller_id=i.seller_id where i.seller_id=$1`;
const canPay = (b: Bill) => ["open", "part_paid", "promise_to_pay"].includes(b.status) && b.balance >= 100;
const money = (n: number) =>
  "₹" + (n / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export async function whatsappDesk(db: Db, seller: number, selected: number | undefined, base: string, now: Date) {
  const bills = (
    await db.query<Omit<Bill, "token"> & { waiting: number }>(
      fields +
        `,
   (select count(*)::int from whatsapp_exchanges w where w.invoice_id=i.id and w.buyer_id=b.id and w.needs_owner and w.owner_reply is null) waiting` +
        from +
        ` and (i.status in ('open','part_paid','promise_to_pay') or exists(select 1 from whatsapp_exchanges w where w.invoice_id=i.id and w.buyer_id=b.id))
     order by waiting desc, b.opted_out_at nulls first,b.whatsapp_opt_in desc,b.phone is null,i.due_date,i.id`,
      [seller],
    )
  ).rows;
  const bill = bills.find((b) => b.id === selected) ?? bills[0];

  const today = istDate(now);
  const until = addDays(today, (await loadSellerSettings(db, seller)).collections.promise.maxDaysAhead);
  if (!bill) return { bills, thread: [], today, until };
  const thread = (
    await db.query<{
      id: number;
      inbound: string;
      intent: string;
      reply: string;
      proposed: string | null;
      at: Date;
      link: string | null;
      waiting: boolean;
      answer: string | null;
      answered: Date | null;
    }>(
      `
 select w.id::int,w.inbound,w.intent,w.reply,w.proposed_on::text proposed,w.created_at as at,
 case when w.has_link and b.whatsapp_opt_in and b.opted_out_at is null and b.phone is not null
   and i.status in ('open','part_paid','promise_to_pay') and i.amount>i.amount_paid
   then $4::text || '/b/' || b.pay_token end link,
 w.needs_owner and w.owner_reply is null waiting,w.owner_reply answer,w.answered_at answered
 from whatsapp_exchanges w join buyers b on b.id=w.buyer_id join invoices i on i.id=w.invoice_id and i.buyer_id=b.id
 where w.seller_id=$1 and w.invoice_id=$2 and w.buyer_id=$3 order by w.id`,
      [seller, bill.id, bill.buyer, base.replace(/\/$/, "")],
    )
  ).rows;
  return { bills, thread, today, until };
}

type Input = { invoice: number; buyer: number; event: string; language: "en" | "hi" | "gu" } & (
  | { action: "message"; text: string }
  | { action: "confirm"; exchange: number }
  | { action: "answer"; exchange: number; text: string }
);

export async function whatsappTurn(db: Db, seller: number, input: Input, now: Date) {
  return db.transaction(async (tx) => {
    const bill = (
      await tx.query<Bill>(fields + ",b.pay_token token" + from + " and i.id=$2 and b.id=$3 for update of b,i", [
        seller,
        input.invoice,
        input.buyer,
      ])
    ).rows[0];
    if (!bill) throw new RuleError("Bill unavailable.");
    const previous = (
      await tx.query<{ id: number }>(`select id::int from whatsapp_exchanges where seller_id=$1 and event_id=$2`, [
        seller,
        input.event,
      ])
    ).rows[0];
    if (previous) return { id: previous.id, duplicate: true };
    const words = replies[input.language];
    const today = istDate(now);
    const inbound = input.action === "confirm" ? "Confirm payment date" : input.text;
    const guess = whatsappIntent(inbound, today);
    const stop = input.action === "message" && guess.intent === "stop";
    if (!stop && (bill.stopped || !bill.consent || !bill.phone))
      throw new RuleError("Check the buyer’s WhatsApp permission, opt-out and phone number.");
    if (input.action === "answer") {
      const result = await tx.query(
        `update whatsapp_exchanges set owner_reply=$5,answered_at=$6 where seller_id=$1 and buyer_id=$2
      and invoice_id=$3 and id=$4 and needs_owner and owner_reply is null returning id`,
        [seller, bill.buyer, bill.id, input.exchange, input.text, now],
      );
      if (!result.rows.length) throw new RuleError("This handoff is unavailable or already answered.");
      await appendAudit(tx, {
        actor: "owner:" + seller,
        action: "whatsapp.answered",
        entityType: "whatsapp_exchange",
        entityId: input.exchange,
        payload: { event: input.event, channel: "WHATSAPP", simulated: true },
        at: now,
      });
      return { id: input.exchange, duplicate: false };
    }
    let intent = guess.intent,
      reply: string,
      link = false,
      proposed: string | null = null,
      waiting = false;
    const getToken = async () => {
      if (!bill.token) {
        bill.token = randomBytes(18).toString("base64url");
        await tx.query("update buyers set pay_token=$2 where id=$1", [bill.buyer, bill.token]);
      }
      return bill.token;
    };
    if (stop) {
      await tx.query(
        "update buyers set opted_out_at=coalesce(opted_out_at,$2), whatsapp_opt_in=false, updated_at=now() where id=$1",
        [bill.buyer, now],
      );
      reply = words.stop;
    } else if (input.action === "confirm") {
      const last = (
        await tx.query<{ id: number; date: string | null; balance: number }>(
          `select id::int,proposed_on::text as date,balance_paise::float8 balance
      from whatsapp_exchanges where seller_id=$1 and buyer_id=$2 and invoice_id=$3 order by id desc limit 1`,
          [seller, bill.buyer, bill.id],
        )
      ).rows[0];
      if (
        !last?.date ||
        last.id !== input.exchange ||
        last.balance !== bill.balance ||
        !["open", "part_paid"].includes(bill.status)
      )
        throw new RuleError("The conversation or balance changed. Request a fresh date.");
      await makePromiseInTransaction(tx, await getToken(), [bill.id], last.date, now);
      intent = "confirmed";
      reply = words.confirmed + " " + last.date + " · " + money(bill.balance);
    } else if (!canPay(bill)) {
      intent = "closed";
      reply = words.closed;
    } else if (intent === "link" || intent === "installments") {
      await getToken();
      link = true;
      reply = words[intent];
    } else if (intent === "balance") {
      reply = words.balance + " · " + bill.bill + " · " + money(bill.balance);
    } else if (intent === "promise") {
      const date = guess.date;
      const until = addDays(today, (await loadSellerSettings(tx, seller)).collections.promise.maxDaysAhead);
      if (bill.reserved || bill.status === "promise_to_pay" || bill.due > until) {
        reply = words.human;
        waiting = true;
      } else if (
        !date ||
        !Number.isFinite(Date.parse(date)) ||
        addDays(date, 0) !== date ||
        date < today ||
        date < bill.due ||
        date > until
      ) {
        reply = words.clarify + " " + (bill.due > today ? bill.due : today) + " – " + until;
      } else {
        proposed = date;
        reply = words.promise + " " + date + " · " + bill.bill + " · " + money(bill.balance) + "?";
      }
    } else {
      waiting = true;
      if (intent === "dispute") {
        await getToken();
        link = true;
      }
      reply = intent === "paid_claim" || intent === "dispute" || intent === "callback" ? words[intent] : words.human;
    }
    const row = (
      await tx.query<{ id: number }>(
        `insert into whatsapp_exchanges
    (seller_id,buyer_id,invoice_id,event_id,inbound,intent,reply,has_link,proposed_on,balance_paise,needs_owner,created_at)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id::int`,
        [seller, bill.buyer, bill.id, input.event, inbound, intent, reply, link, proposed, bill.balance, waiting, now],
      )
    ).rows[0]!;
    await appendAudit(tx, {
      actor: "owner:" + seller,
      action: "whatsapp." + intent,
      entityType: "whatsapp_exchange",
      entityId: row.id,
      payload: {
        buyer: bill.buyer,
        invoice: bill.id,
        channel: "WHATSAPP",
        simulated: true,
        event: input.event,
        balancePaise: bill.balance,
        currency: "INR",
        proposed,
        waiting,
      },
      at: now,
    });
    return { id: row.id, duplicate: false };
  });
}
