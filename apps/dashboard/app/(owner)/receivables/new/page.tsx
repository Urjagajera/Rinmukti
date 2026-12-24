import { randomUUID } from "node:crypto";
import Link from "next/link";
import { ownerGet } from "@/lib/ownerApi";
import type { BuyerRow } from "@/lib/ownerTypes";
import { addBill } from "../actions";
import { BillForm } from "../BillForm";

export default async function NewBillPage({ searchParams }: { searchParams: Promise<{ buyer?: string }> }) {
  const { buyer } = await searchParams;
  const { buyers } = await ownerGet<{ buyers: BuyerRow[] }>("/api/owner/buyers");
  const list = buyers.map((b) => ({ code: b.buyerCode, name: b.name })).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <>
      <p className="crumb"><Link href="/receivables">Bills</Link> / New</p>
      <div className="topbar"><div>
        <h1>Add a bill</h1>
        <p className="sub">For a buyer you already have. Reminders are planned as soon as it is saved.</p>
      </div></div>
      {list.length === 0
        ? <p>You have no buyers yet. <Link href="/upload">Upload your first bills</Link> and the buyers in them are added too.</p>
        : <BillForm action={addBill} buyers={list} submission={randomUUID()}
            initial={{ buyerCode: list.find((b) => b.code === String(buyer ?? "").toUpperCase())?.code ?? "" }} />}
      <p className="hint">New buyer? <Link href="/upload">Upload a file or a scanned bill</Link>.</p>
    </>
  );
}
