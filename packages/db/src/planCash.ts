/** M73: the facts behind a plan preview, read together so a payment is in both the balance and the bill, or in neither. Read only. */
import { addDays, messageLanguage, PLAN_PREVIEW_DAYS, previewPlan, renderPlanRequest, type PlanPreview, type Split } from "@rinmukti/core";
import type { Db } from "./client";
import { readCashFacts } from "./cash";
import { RuleError } from "./errors";
import { splitBalance, type Step } from "./installments";

export type PlanCash =
  /** Why there is nothing to compare. payments: three or four, which are still judged by hand. */
  | { ready: false; reason: "payments" | "no_balance" | "changed" | "too_far" }
  | ({ ready: true; /** Age in days, when the owner should type the balance again. */ oldBalance: number | null; noOutgoings: boolean;
      /** In the buyer's language, for the owner to read and change. Holds nothing about the owner's cash. */ request: string | null } & PlanPreview);

export async function getPlanCash(db: Db, sellerId: number, planId: number, today: string, own?: { dates: string[]; first: string }): Promise<PlanCash> {
  return db.transaction(async (tx): Promise<PlanCash> => {
    await tx.exec("set transaction isolation level repeatable read");
    const p = (await tx.query<{ invoice: number; bill: string; language: string; schedule: Step[]; total: number; same: boolean }>(
      `select i.id::int as invoice, i.invoice_number as bill, b.preferred_language as language, p.schedule, p.total_paise::float8 as total,
              (i.status in ('open', 'part_paid') and i.buyer_id = p.buyer_id and i.amount_paid * 100 = p.base_paid
                and (i.amount - i.amount_paid) * 100 = p.total_paise) as same
         from installment_plans p join invoices i on i.id = p.invoice_id join buyers b on b.id = i.buyer_id
        where i.seller_id = $1 and p.id = $2 and p.status = 'pending' and p.proposed_by = 'buyer'`, [sellerId, planId])).rows[0];
    if (!p) throw new RuleError("This request is unavailable or already reviewed.");
    // The same test as approval: a plan that could not be approved is not worth comparing.
    if (!p.same || p.schedule[0]!.date < today) return { ready: false, reason: "changed" };
    if (p.schedule.length !== 2) return { ready: false, reason: "payments" };
    const last = addDays(today, PLAN_PREVIEW_DAYS);
    if (p.schedule[1]!.date > last) return { ready: false, reason: "too_far" };

    let split: Split | undefined;
    if (own) {
      if (!/^\d{1,12}(\.\d{1,2})?$/.test(own.first)) throw new RuleError("Enter the first payment as an amount.");
      const rest = p.total - Math.round(Number(own.first) * 100);
      if (rest < 100) throw new RuleError("Leave at least ₹1 for the second payment.");
      if (own.dates.some((d) => d > last)) throw new RuleError("Choose dates within 90 days.");
      split = splitBalance(p.total, own.dates, [own.first, (rest / 100).toFixed(2)], today) as Split;
    }
    const facts = await readCashFacts(tx, sellerId, today);
    if (!facts.balance) return { ready: false, reason: "no_balance" };
    const preview = previewPlan({ ...facts.cash, today, invoiceId: p.invoice, asked: p.schedule as Split, own: split });
    return {
      ready: true, oldBalance: facts.balance.askAgain ? facts.balance.age : null, noOutgoings: facts.cash.outgoings.length === 0, ...preview,
      request: preview.verdict === "ask" ? renderPlanRequest({ language: messageLanguage(p.language), bill: p.bill, split: preview.revised!.split }) : null,
    };
  });
}
