import { believableDate, type OpenBill, type RiskBand } from "@rinmukti/core";
import type { Db } from "./client";
import { eligibleForVoice } from "./voice";
import { remainingSchedule, type Step } from "./installments";

/** Each unpaid rupee enters the projection once. An approved schedule replaces
 * its umbrella promise and the invoice estimate. Pending requests have no effect. */
export async function loadCashBills(db: Db, sellerId: number, today: string): Promise<OpenBill[]> {
  const rows = await db.query<{
    id: number;
    bill: string;
    call_blocked: boolean;
    buyer_code: string;
    name: string;
    owed: number;
    paid: number;
    due_date: string;
    expected: string | null;
    band: RiskBand | null;
    status: string;
    promised_on: string | null;
    schedule: Step[] | null;
    base: number | null;
  }>(
    `select i.id,i.invoice_number bill,b.buyer_code,b.name,
    not (${eligibleForVoice}) as call_blocked,
    ((i.amount-i.amount_paid)*100)::float8 owed,(i.amount_paid*100)::float8 paid,
    i.due_date::text,i.expected_pay_date::text expected,i.late_band band,i.status,
    p.promised_on::text,a.schedule,a.base_paid::float8 base
   from invoices i join buyers b on b.id=i.buyer_id and b.seller_id=i.seller_id
   left join invoice_promises p on p.invoice_id=i.id and p.buyer_id=b.id and p.status='active'
   left join installment_plans a on a.invoice_id=i.id and a.buyer_id=b.id and a.status='active'
   where i.seller_id=$1 and i.status not in ('paid','written_off')
   order by i.id`,
    [sellerId],
  );
  return rows.rows.flatMap((r): OpenBill[] => {
    const bill: OpenBill = {
      invoiceId: Number(r.id),
      invoiceNumber: r.bill,
      callBlocked: r.call_blocked,
      buyerCode: r.buyer_code,
      buyerName: r.name,
      owed: r.owed / 100,
      dueDate: r.due_date,
      band: r.band,
      disputed: r.status === "disputed",
      promised: !!r.promised_on && r.promised_on >= today,
      expectedOn: r.expected,
    };
    if (bill.disputed) return [bill];
    if (r.schedule && r.base !== null) {
      const steps = remainingSchedule(r.schedule, r.paid - r.base).filter((s) => s.remaining > 0);
      // Leave an overdue or out-of-sync plan out until the next settlement run.
      if (
        !bill.promised ||
        steps.some((s) => s.date < today) ||
        steps.reduce((sum, s) => sum + s.remaining, 0) !== r.owed
      )
        return [{ ...bill, expectedOn: null }];
      return steps.map((s) => ({ ...bill, installment: true, owed: s.remaining / 100, expectedOn: s.date }));
    }
    if (r.promised_on) bill.expectedOn = bill.promised ? r.promised_on : null;
    return [bill];
  });
}

export function expectedTotal(bills: OpenBill[], today: string, from: string, until: string) {
  let total = 0;
  for (const bill of bills) {
    const date = believableDate(bill, today);
    if (date && date >= from && date <= until) total += Math.round(bill.owed * 100);
  }
  return total / 100;
}
