"use client";
import { useActionState } from "react";
import type { BillState } from "./actions";

type Buyer = { code: string; name: string };

/** One form for a new bill (with buyers) and for a correction (with a reason). */
export function BillForm({ action, initial, buyers, submission }: {
  action: (state: BillState, fd: FormData) => Promise<BillState>;
  initial: Record<string, string>;
  buyers?: Buyer[];
  submission?: string;
}) {
  const [state, submit, busy] = useActionState(action, {});
  const value = (key: string) => state.values?.[key] ?? initial[key] ?? "";
  return (
    // The key puts typed values back after an error, because the browser clears the form when it is sent.
    <form action={submit} className="card bill-form" key={JSON.stringify(state.values ?? {})}>
      {submission && <input type="hidden" name="submission" value={submission} />}
      {state.error && <div role="alert" className="banner critical">{state.error}</div>}
      {buyers && <>
        <label>Buyer
          <select name="buyerCode" required defaultValue={value("buyerCode")}>
            <option value="">Choose a buyer</option>
            {buyers.map((b) => <option key={b.code} value={b.code}>{b.name} ({b.code})</option>)}
          </select>
        </label>
        <label>Bill number<input name="number" required maxLength={60} autoComplete="off" defaultValue={value("number")} /></label>
      </>}
      <label>Bill date<input type="date" name="invoiceDate" required defaultValue={value("invoiceDate")} /></label>
      <label>Due date<input type="date" name="dueDate" required defaultValue={value("dueDate")} /></label>
      <label>Bill total (₹)<input name="amount" required inputMode="decimal" maxLength={40} autoComplete="off" placeholder="1,25,000" defaultValue={value("amount")} /></label>
      {buyers
        ? <label>Already received (₹), optional<input name="received" inputMode="decimal" maxLength={40} autoComplete="off" defaultValue={value("received")} /></label>
        : <label>Why it is changing<input name="reason" required minLength={3} maxLength={300} defaultValue={value("reason")} /></label>}
      <button type="submit" disabled={busy}>{busy ? "Saving…" : buyers ? "Save bill" : "Save correction"}</button>
    </form>
  );
}
