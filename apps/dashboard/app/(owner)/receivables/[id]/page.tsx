import { Only } from "@/components/Only";
import Link from "next/link";
import { notFound } from "next/navigation";
import { day } from "@/components/owner";
import { inrExact as inr, istToday } from "@/lib/format";
import { ownerGet } from "@/lib/ownerApi";
import { SOURCE_LABEL, STATUS_LABEL } from "@/lib/ownerTypes";
import type { getOwnerBill } from "../../../../../../packages/db/src/ownerBills";
import type { BillPayment } from "../../../../../../packages/db/src/offlinePayments";
import { addPayment, changeBill, undoPayment } from "../actions";
import { PaymentForm, UndoForm } from "../PaymentForm";
import { BillForm } from "../BillForm";

export default async function BillPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string }> }) {
  const { id } = await params;
  if (!/^[1-9]\d{0,15}$/.test(id)) notFound();
  const [b, { saved }] = await Promise.all([ownerGet<Awaited<ReturnType<typeof getOwnerBill>> & { payments: BillPayment[] }>(`/api/owner/bills/${id}`), searchParams]);
  return (
    <>
      <p className="crumb"><Link href="/receivables">Bills</Link> / {b.number}</p>
      <div className="topbar"><div>
        <h1>{b.number}</h1>
        <p className="sub"><Link href={`/buyers/${encodeURIComponent(b.buyerCode)}`}>{b.buyerName}</Link> · {STATUS_LABEL[b.status] ?? b.status}</p>
      </div></div>
      {saved === "new" && <div role="status" className="banner good">Bill saved. Reminders are planned.</div>}
      {saved === "changed" && <div role="status" className="banner good">Correction saved. The balance and future reminders are updated.</div>}
      {saved === "payment" && <div role="status" className="banner good">Payment recorded. {b.status === "paid" ? "The bill is settled, so its reminders and calls have stopped." : "Reminders now ask for the new balance."}</div>}
      {saved === "undone" && <div role="status" className="banner good">Payment undone. The balance and reminders are back as they were.</div>}
      <dl className="facts">
        <div><dt>Bill total</dt><dd><b>{inr(b.amount)}</b><span>Dated {day(b.invoiceDate)}</span></dd></div>
        <div><dt>Received</dt><dd><b>{inr(b.received)}</b><span>From your books, online, cash or bank</span></dd></div>
        <div><dt>Still owed</dt><dd><b>{inr(b.amount - b.received)}</b><span>Due {day(b.dueDate)}</span></dd></div>
      </dl>
      <h2>Payments</h2>
      {b.payments.length === 0 && <p className="hint">{b.received > 0 ? `Your books show ${inr(b.received)} received, without a date.` : "Nothing received yet."}</p>}
      {b.payments.length > 0 && <ul className="payments">
        {b.payments.map((p, n) => <li key={n}>
          <div className="payment-row"><span>{p.undone ? <s>{inr(p.amount)}</s> : <b>{inr(p.amount)}</b>} · {SOURCE_LABEL[p.source]}{p.undone && " · Undone"}</span><span className="hint">{day(p.paidOn)}</span></div>
          {(p.reference || p.details || p.by) && <p className="hint">{[p.reference && `Reference ${p.reference}`, p.details, p.by && `Recorded by ${p.by}`].filter(Boolean).join(" · ")}</p>}
          {p.others.length > 0 && <p className="hint">The same payment also covers {p.others.join(", ")}.</p>}
          {p.unallocated > 0 && <p className="hint">{inr(p.unallocated)} of this payment is not used on any bill.</p>}
          {p.undone
            ? <p className="hint">Undone on {day(p.undone.on)} by {p.undone.by}: {p.undone.reason}</p>
            : p.receiptId && <Only may="bills"><UndoForm action={undoPayment.bind(null, b.id, p.receiptId)} others={p.others} /></Only>}
        </li>)}
      </ul>}
      {b.status !== "paid" && b.status !== "written_off" && <Only may="bills">
        <details className="record-payment" key={b.received}><summary className="button">Record a payment</summary>
          <PaymentForm action={addPayment.bind(null, b.id)} owed={b.amount - b.received} today={istToday()} submission={crypto.randomUUID()} />
        </details>
        <p className="hint">Many payments at once? <Link href="/activity/statement">Match a bank statement</Link></p>
      </Only>}
      <Only may="bills"><h2>Correct this bill</h2>
      {b.locked ? <p className="hint">{b.locked}</p> : <>
        <p className="hint">For typing mistakes in the dates or the total. Messages already sent are not changed.</p>
        <BillForm action={changeBill.bind(null, b.id)} initial={{ invoiceDate: b.invoiceDate, dueDate: b.dueDate, amount: b.amount.toLocaleString("en-IN", { maximumFractionDigits: 2 }) }} />
      </>}</Only>
    </>
  );
}
