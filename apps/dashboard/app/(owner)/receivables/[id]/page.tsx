import { Only } from "@/components/Only";
import Link from "next/link";
import { notFound } from "next/navigation";
import { day } from "@/components/owner";
import { inr } from "@/lib/format";
import { ownerGet } from "@/lib/ownerApi";
import { STATUS_LABEL } from "@/lib/ownerTypes";
import type { getOwnerBill } from "../../../../../../packages/db/src/ownerBills";
import { changeBill } from "../actions";
import { BillForm } from "../BillForm";

export default async function BillPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string }> }) {
  const { id } = await params;
  if (!/^[1-9]\d{0,15}$/.test(id)) notFound();
  const [b, { saved }] = await Promise.all([ownerGet<Awaited<ReturnType<typeof getOwnerBill>>>(`/api/owner/bills/${id}`), searchParams]);
  return (
    <>
      <p className="crumb"><Link href="/receivables">Bills</Link> / {b.number}</p>
      <div className="topbar"><div>
        <h1>{b.number}</h1>
        <p className="sub"><Link href={`/buyers/${encodeURIComponent(b.buyerCode)}`}>{b.buyerName}</Link> · {STATUS_LABEL[b.status] ?? b.status}</p>
      </div></div>
      {saved === "new" && <div role="status" className="banner good">Bill saved. Reminders are planned.</div>}
      {saved === "changed" && <div role="status" className="banner good">Correction saved. The balance and future reminders are updated.</div>}
      <dl className="facts">
        <div><dt>Bill total</dt><dd><b>{inr(b.amount)}</b><span>Dated {day(b.invoiceDate)}</span></dd></div>
        <div><dt>Received</dt><dd><b>{inr(b.received)}</b><span>From your books or online payments</span></dd></div>
        <div><dt>Still owed</dt><dd><b>{inr(b.amount - b.received)}</b><span>Due {day(b.dueDate)}</span></dd></div>
      </dl>
      <Only may="bills"><h2>Correct this bill</h2>
      {b.locked ? <p className="hint">{b.locked}</p> : <>
        <p className="hint">For typing mistakes in the dates or the total. Messages already sent are not changed.</p>
        <BillForm action={changeBill.bind(null, b.id)} initial={{ invoiceDate: b.invoiceDate, dueDate: b.dueDate, amount: b.amount.toLocaleString("en-IN", { maximumFractionDigits: 2 }) }} />
      </>}</Only>
    </>
  );
}
