import { askIntent, compareCash, type Answer } from "@rinmukti/core";
import type { Db } from "./client";
import { buyerCredit } from "./credit";
import { readCashView } from "./cash";
import { getOwnerOverview } from "./owner";
import { getOwnerTasks } from "./reminders";

const money = (n: number) =>
  n.toLocaleString("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: Number.isInteger(n) ? 0 : 2 });
const link = (label: string, href: string) => ({ label, href });
const bills = link("Review bills", "/receivables");
const cash = link("Open cash forecast", "/cash");
const credit = link("Review buyer credit", "/credit");
const buyerBills = (code: string) => "/receivables?buyer=" + encodeURIComponent(code);

export const NOT_YOURS = { status: "missing" as const, headline: "Your role does not include this.", detail: "Ask an owner of the business if you need it." };

/** No free-form SQL, outbound actions or seller IDs from the question. */
export async function askOwner(db: Db, seller: number, asOf: string, question: string, may = { cash: true, credit: true }): Promise<Answer> {
  const intent = askIntent(question);
  const base = { asOf, topic: intent.topic, records: [], status: "answer" as const };
  if (intent.topic === "unknown")
    return {
      ...base,
      status: "unsupported",
      headline: "I can’t answer that question yet.",
      detail:
        "Try one of the suggested questions or enter a buyer code like “Buyer B001”. I can only read your records.",
    };
  if ((intent.topic === "cash" && !may.cash) || (intent.topic === "credit" && !may.credit)) {
    return { ...base, ...NOT_YOURS };
  }
  return db.transaction(async (tx): Promise<Answer> => {
    await tx.exec("set transaction isolation level repeatable read, read only");
    const missing = (headline: string, detail: string, source: NonNullable<Answer["source"]>): Answer => ({
      ...base,
      status: "missing",
      headline,
      detail,
      source,
    });
    if (intent.topic === "cash") {
      const view = await readCashView(tx, seller, asOf);
      if (!view.comparison)
        return missing(
          "I need an opening balance.",
          "Enter your bank balance and scheduled expenses to see the 30-day forecast.",
          cash,
        );
      const window = view.comparison;
      const { expected } = compareCash(window, 0, { kind: "all" });
      const gap = expected.first;
      return {
        ...base,
        source: cash,
        headline: gap
          ? `Estimated shortfall of ${money(gap.gap)} on ${gap.date}`
          : "No shortfall projected in the next 30 days.",
        detail: `Compared with your ${money(window.keepAtLeast)} minimum at the end of each day through ${window.until}. Only recorded bills and scheduled expenses are included.${view.balance?.askAgain ? " Update your older bank balance before relying on this estimate." : ""}`,
        records: [
          { label: "Estimated receipts", detail: money(expected.total), href: "/cash" },
          { label: "Projected closing balance", detail: money(expected.end), href: "/cash" },
        ],
      };
    }
    const exists = await tx.query("select 1 from invoices where seller_id=$1 limit 1", [seller]);
    if (!exists.rows.length)
      return missing(
        "No invoices on file yet.",
        "Upload your bills to start answering questions about this business.",
        link("Upload bills", "/upload"),
      );
    if (intent.topic === "calls") {
      const tasks = await getOwnerTasks(tx, seller, true);
      const unique = new Map<string, (typeof tasks)[number]>();
      for (const t of tasks) if (!unique.has(t.buyerCode)) unique.set(t.buyerCode, t);
      const source = link("Review all call tasks", "/tasks");
      if (!unique.size)
        return missing(
          "No eligible calls in your queue.",
          "Only open tasks with a phone number and no contact hold are shown. Check Calls for tasks needing a decision.",
          source,
        );
      return {
        ...base,
        source,
        headline: `${unique.size} ${unique.size === 1 ? "buyer" : "buyers"} to review for a call`,
        detail:
          "Up to five buyers, oldest open task first. Amounts are for the linked bill only. Check consent and timing before calling.",
        records: [...unique.values()]
          .slice(0, 5)
          .map((t) => ({
            label: t.buyerName,
            href: `/tasks#task-${t.reminderId}`,
            detail: `${t.invoiceNumber} · ${money(t.outstanding)} · ${t.missedPromise ? "Missed promise " + t.missedPromise : "Due " + t.dueDate}`,
          })),
      };
    }
    if (intent.topic === "buyer" || intent.topic === "credit") {
      const profiles = await buyerCredit(tx, seller, asOf);
      if (intent.topic === "buyer") {
        const p = profiles.find((p) => p.code === intent.code);
        if (!p)
          return missing("Buyer code not found.", "Check the code in your buyer list.", link("Open buyers", "/buyers"));
        return {
          ...base,
          source: may.credit ? link("Check buyer credit", "/credit?buyer=" + encodeURIComponent(p.code)) : link("Open buyer", "/buyers/" + encodeURIComponent(p.code)),
          headline: `${p.name} · ${p.code}`,
          detail:
            !may.credit ? "What this buyer owes now." : p.score === null
              ? "Limited payment history. A credit score needs three qualifying settled bills."
              : `Credit score ${p.score}/100. ${p.warnings.join(" ")}`,
          records: [
            { label: "Outstanding", detail: money(p.outstanding / 100), href: buyerBills(p.code) },
            { label: "Overdue", detail: money(p.overdue / 100), href: buyerBills(p.code) },
          ],
        };
      }
      const flagged = profiles.filter((p) => p.warnings.length);
      return {
        ...base,
        source: credit,
        headline: flagged.length
          ? `${flagged.length} ${flagged.length === 1 ? "buyer has" : "buyers have"} credit warnings`
          : "No credit warnings recorded.",
        detail: `Showing up to five by overdue amount. Limited payment history prevents scoring for ${profiles.filter((p) => p.score === null).length} of ${profiles.length} buyers.`,
        records: flagged
          .slice(0, 5)
          .map((p) => ({ label: p.name, detail: p.warnings[0]!, href: "/credit?buyer=" + encodeURIComponent(p.code) })),
      };
    }
    const o = await getOwnerOverview(tx, seller, asOf);
    const s = o.summary;
    switch (intent.topic) {
      case "overdue": {
        const top = (
          await tx.query<{ name: string; code: string; amount: string }>(
            `select b.name,b.buyer_code code,sum(i.amount-i.amount_paid)::text amount
 from invoices i join buyers b on b.id=i.buyer_id and b.seller_id=i.seller_id
 where i.seller_id=$1 and i.status not in ('paid','written_off') and i.due_date<$2::date
 group by b.id order by sum(i.amount-i.amount_paid) desc,b.id limit 5`,
            [seller, asOf],
          )
        ).rows;
        return {
          ...base,
          source: bills,
          amount: s.overdue,
          headline: `${money(s.overdue)} overdue`,
          detail:
            "Unpaid balances due before today, including disputed and promised bills. The breakdown shows up to five buyers with the largest overdue balances.",
          records: top.map((b) => ({
            label: b.name,
            detail: money(Number(b.amount)) + " overdue",
            href: buyerBills(b.code),
          })),
        };
      }
      case "outstanding":
        return {
          ...base,
          source: bills,
          amount: s.outstanding,
          headline: `${money(s.outstanding)} outstanding`,
          detail: `Across ${s.openInvoices} open bills, including ${money(s.overdue)} overdue. Paid and written-off bills are excluded.`,
        };
      case "received":
        return {
          ...base,
          source: link("Review payments", "/activity"),
          amount: o.received.last30Days,
          headline: `${money(o.received.last30Days)} received in the last 30 days`,
          detail: `${o.received.payments30Days} payments: from the books, online, cash or bank. Promises are excluded.`,
        };
      case "promises":
        return {
          ...base,
          source: bills,
          amount: o.promises.amount,
          headline: `${money(o.promises.amount)} under active promises`,
          detail: `${o.promises.invoices} bills with commitments. These amounts are still unpaid.`,
        };
      case "disputes":
        return {
          ...base,
          source: link("Review disputes", "/disputes"),
          headline: `${o.openDisputes} open ${o.openDisputes === 1 ? "dispute" : "disputes"}`,
          detail: "Collections are paused on the affected bills.",
        };
      case "forecast":
        if (s.openInvoices > 0 && s.expectedSoon === 0)
          return {
            ...missing(
              "No expected receipts in this window.",
              `No eligible payment dates fall within the next ${s.expectedWithinDays} days. Check open bills for missing estimates or disputes.`,
              bills,
            ),
            amount: 0,
          };
        return {
          ...base,
          source: bills,
          amount: s.expectedSoon,
          headline: `${money(s.expectedSoon)} expected over ${s.expectedWithinDays} days`,
          detail:
            "Estimate from eligible unpaid bills, active promises and installments, starting today. Actual receipts can differ.",
        };
      default:
        throw new Error("Unsupported question");
    }
  });
}
