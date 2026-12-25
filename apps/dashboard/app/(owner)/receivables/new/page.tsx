import { Only } from "@/components/Only";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { ownerGet } from "@/lib/ownerApi";
import type { BuyerRow, SettingsResponse } from "@/lib/ownerTypes";
import { addBill } from "../actions";
import { BillForm } from "../BillForm";

export default async function NewBillPage({ searchParams }: { searchParams: Promise<{ buyer?: string }> }) {
  const { buyer } = await searchParams;
  const [{ buyers }, { settings }] = await Promise.all([ownerGet<{ buyers: BuyerRow[] }>("/api/owner/buyers"), ownerGet<SettingsResponse>("/api/owner/settings")]);
  const list = buyers.map((b) => ({ code: b.buyerCode, name: b.name })).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <>
      <p className="crumb"><Link href="/receivables">Bills</Link> / New</p>
      <div className="topbar"><div>
        <h1>Add a bill</h1>
        <p className="sub">Reminders are planned as soon as it is saved.</p>
      </div></div>
      <Only may="bills" locked><BillForm action={addBill} buyers={list} submission={randomUUID()} creditDays={settings.billing.creditDays}
        initial={{ buyerCode: list.find((b) => b.code === String(buyer ?? "").toUpperCase())?.code ?? "" }} /></Only>
      <p className="hint">Many bills? <Link href="/upload">Upload a file or a scanned bill</Link>.</p>
    </>
  );
}
