/**
 * M18: the owner's cash ahead. The rules are in core cashForecast.ts; here the facts are collected.
 *
 * The balance is what the owner typed on one day. Until they type a new one, it is carried forward: money
 * recorded as received after that day is added, and their payments that fell due since then are taken off.
 * Payments dated the same day as the balance count as still to be made, the safer reading.
 */
import { addDays, forecastCash, outgoingDates, type CashForecast, buildCashWindow, type CashWindow, type Outgoing, type Repeats } from "@rinmukti/core";
import { loadCashBills } from "./cashBills";
import type { Db } from "./client";
import { appendAudit } from "./audit";
import { NotFoundError, RuleError } from "./errors";
import { loadSellerSettings } from "./loadSettings";

const MAX_AMOUNT = 100_000_000_000;

export interface CashView {
  balance: { amount: number; asOf: string; /** Days since the owner typed it. */ age: number; askAgain: boolean } | null;
  outgoings: Array<{ id: number; name: string; amount: number; repeats: Repeats; nextDue: string }>;
  /** Null until the owner has typed a balance. */
  comparison?: CashWindow & { received30: number };
  forecast: CashForecast | null;
}

async function loadBalance(db: Db, sellerId: number) {
  const r = (await db.query<{ id: number; balance: string; as_of: string }>(
    "select id, balance::text, as_of::text from cash_balances where seller_id = $1 order by id desc limit 1",
    [sellerId],
  )).rows[0];
  return r ? { id: Number(r.id), amount: Number(r.balance), asOf: r.as_of } : null;
}

async function loadOutgoings(db: Db, sellerId: number): Promise<Outgoing[]> {
  return (await db.query<{ id: number; name: string; amount: string; first_due: string; repeats: Repeats; paid_through: string | null }>(
    `select id, name, amount::text, first_due::text, repeats, paid_through::text from cash_outgoings
      where seller_id = $1 and removed_at is null order by first_due, id`,
    [sellerId],
  )).rows.map((r) => ({ id: Number(r.id), name: r.name, amount: Number(r.amount), firstDue: r.first_due, repeats: r.repeats, paidThrough: r.paid_through }));
}

/** The typed balance carried forward to the start of `today`'s payments. */
async function balanceToday(db: Db, sellerId: number, b: { id: number; amount: number; asOf: string }, outgoings: Outgoing[], today: string): Promise<number> {
  const received = Number((await db.query<{ total: string }>(
    `select coalesce(sum(p.amount), 0)::text as total from invoice_payments p join invoices i on i.id = p.invoice_id
      where i.seller_id = $1 and p.paid_on <= $3::date
        and (p.paid_on > $2::date
             -- Online or cash, recorded later on the same day, so not in the balance the owner typed. A bank deposit of
             -- that day is left out: the balance they read off the bank may already hold it.
             or (p.paid_on = $2::date and p.source in ('gateway', 'cash')
                 and p.created_at > (select created_at from cash_balances where id = $4)))`,
    [sellerId, b.asOf, today, b.id],
  )).rows[0]!.total);
  const yesterday = addDays(today, -1);
  const paid = outgoings.reduce((s, o) => s + o.amount * outgoingDates(o, b.asOf, yesterday).length, 0);
  return Math.round((b.amount + received - paid) * 100) / 100;
}

/** The next date this payment is due, counting one from since the balance was typed only if it is still ahead. */
const nextDue = (o: Outgoing, today: string) => outgoingDates(o, today, addDays(today, 800))[0] ?? null;

export async function getCashView(db: Db, sellerId: number, today: string): Promise<CashView> {
  // A gateway payment must be seen on both sides (cash and outstanding) or neither.
  return db.transaction(async tx => {
    await tx.exec("set transaction isolation level repeatable read");
    return readCashView(tx, sellerId, today);
  });
}

/** What every cash projection starts from. Without a typed balance the start is 0 and means nothing. */
export async function readCashFacts(db: Db, sellerId: number, today: string) {
  const { cashWarning } = (await loadSellerSettings(db, sellerId)).collections;
  const [b, outgoings] = [await loadBalance(db, sellerId), await loadOutgoings(db, sellerId)];
  const age = b ? Math.round((Date.parse(today) - Date.parse(b.asOf)) / 86_400_000) : 0;
  return {
    balance: b && { amount: b.amount, asOf: b.asOf, age, askAgain: age >= cashWarning.askBalanceAfterDays },
    cash: {
      outgoings, keepAtLeast: cashWarning.keepAtLeast,
      bills: b ? await loadCashBills(db, sellerId, today) : [],
      startBalance: b ? await balanceToday(db, sellerId, b, outgoings, today) : 0,
    },
  };
}

export async function readCashView(db: Db, sellerId: number, today: string): Promise<CashView> {
  const { cashWarning } = (await loadSellerSettings(db, sellerId)).collections;
  const { balance, cash } = await readCashFacts(db, sellerId, today);
  const { outgoings: all, bills, startBalance } = cash;
  const outgoings = all
    .map((o) => ({ id: o.id, name: o.name, amount: o.amount, repeats: o.repeats, nextDue: nextDue(o, today) }))
    .filter((o): o is typeof o & { nextDue: string } => o.nextDue !== null)
    .sort((a, b) => a.nextDue.localeCompare(b.nextDue));
  if (!balance) return { balance: null, outgoings, forecast: null };

  const received = await db.query<{total: string}>(
    `select coalesce(sum(p.amount),0)::text as total from invoice_payments p join invoices i on i.id=p.invoice_id
     where i.seller_id=$1 and p.paid_on > $2::date - 30 and p.paid_on <= $2::date`,
    [sellerId, today],
  );
  return {
    balance,
    outgoings,
    comparison: {
      ...buildCashWindow(today, startBalance, cashWarning.keepAtLeast, bills, all),
      received30: Number(received.rows[0]!.total),
    },
    forecast: forecastCash({
      today,
      startBalance,
      keepAtLeast: cashWarning.keepAtLeast,
      weeksAhead: cashWarning.weeksAhead,
      outgoings: all,
      bills,
    }),
  };
}

const audit = (db: Db, sellerId: number, actor: string, action: string, payload: Record<string, unknown>, at: Date) =>
  // Amounts are the owner's private books: the log says what changed, not how much.
  appendAudit(db, { actor, action, entityType: "seller", entityId: sellerId, payload, at });

export async function saveCashBalance(db: Db, sellerId: number, amount: number, today: string, actor: string, at: Date): Promise<void> {
  if (!Number.isFinite(amount) || Math.abs(amount) > MAX_AMOUNT) throw new RuleError("Enter the balance as an amount.");
  await db.transaction(async (tx) => {
    await tx.query("insert into cash_balances (seller_id, balance, as_of) values ($1, $2, $3)", [sellerId, amount, today]);
    await audit(tx, sellerId, actor, "cash.balance", { asOf: today }, at);
  });
}

export async function addOutgoing(
  db: Db,
  sellerId: number,
  o: { name: string; amount: number; firstDue: string; repeats: Repeats },
  today: string,
  actor: string,
  at: Date,
): Promise<void> {
  if (!Number.isFinite(o.amount) || o.amount <= 0 || o.amount > MAX_AMOUNT) throw new RuleError("Enter the amount to pay.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(o.firstDue) || new Date(`${o.firstDue}T00:00:00Z`).toJSON()?.slice(0, 10) !== o.firstDue) throw new RuleError("Choose the date to pay.");
  if (o.firstDue < today) throw new RuleError("Choose today or a later date.");
  if (o.firstDue > addDays(today, 730)) throw new RuleError("Choose a date within two years.");
  await db.transaction(async (tx) => {
    const r = await tx.query<{ id: number }>(
      "insert into cash_outgoings (seller_id, name, amount, first_due, repeats) values ($1, $2, $3, $4, $5) returning id",
      [sellerId, o.name.trim(), o.amount, o.firstDue, o.repeats],
    );
    await audit(tx, sellerId, actor, "cash.outgoing_added", { outgoingId: Number(r.rows[0]!.id), repeats: o.repeats }, at);
  });
}

/** Paid now, on or before its date: the next one is due after it, and the balance goes down by the amount. */
export async function markOutgoingPaid(db: Db, sellerId: number, id: number, today: string, actor: string, at: Date): Promise<void> {
  await db.transaction(async (tx) => {
    // One change at a time per seller, so two clicks cannot take the money off twice for one payment.
    await tx.query("select id from sellers where id = $1 for update", [sellerId]);
    const all = await loadOutgoings(tx, sellerId);
    const o = all.find((x) => x.id === id);
    const due = o && nextDue(o, today);
    if (!o || !due) throw new NotFoundError("This payment was not found.");
    const balance = await loadBalance(tx, sellerId);
    if (balance) {
      const now = await balanceToday(tx, sellerId, balance, all, today);
      await tx.query("insert into cash_balances (seller_id, balance, as_of) values ($1, $2, $3)", [sellerId, now - o.amount, today]);
    }
    await tx.query("update cash_outgoings set paid_through = $2 where id = $1", [id, due]);
    await audit(tx, sellerId, actor, "cash.outgoing_paid", { outgoingId: id, due }, at);
  });
}

export async function removeOutgoing(db: Db, sellerId: number, id: number, actor: string, at: Date): Promise<void> {
  await db.transaction(async (tx) => {
    const r = await tx.query("update cash_outgoings set removed_at = $3 where id = $1 and seller_id = $2 and removed_at is null returning id", [id, sellerId, at]);
    if (!r.rows.length) throw new NotFoundError("This payment was not found.");
    await audit(tx, sellerId, actor, "cash.outgoing_removed", { outgoingId: id }, at);
  });
}
