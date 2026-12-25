"use client";
import { useActionState, useState } from "react";
import { parseLooseAmount } from "../../../../../packages/core/src/tableImport";
import { inrExact as inr } from "@/lib/format";
import type { BillState, PaymentState } from "./actions";

/** Cash, or money seen in the bank account, for one bill. Shows the balance before and after while typing. */
export function PaymentForm({ action, owed, today, submission }: {
  action: (state: PaymentState, fd: FormData) => Promise<PaymentState>; owed: number; today: string; submission: string;
}) {
  const [state, submit, busy] = useActionState(action, {});
  const v = state.values ?? {};
  const [method, setMethod] = useState("cash");
  const [amount, setAmount] = useState("");
  const paying = parseLooseAmount(amount);
  const left = paying === null ? null : Math.round((owed - paying) * 100) / 100;
  return (
    <form action={submit} className="card bill-form" key={JSON.stringify(state)}>
      <input type="hidden" name="submission" value={submission} />
      {state.error && <div role="alert" className="banner critical">{state.error}</div>}
      {state.question && <div role="alert" className="banner warning">
        <p>{state.question} If this is the same money, do not record it again.</p>
        <label className="tick"><input type="checkbox" name="separate" required /> This is a different payment</label>
      </div>}
      <label>How it came
        <select name="method" value={method} onChange={(e) => setMethod(e.target.value)}>
          <option value="cash">Cash</option>
          <option value="bank">Bank transfer or cheque</option>
        </select>
      </label>
      <label>Amount received (₹)<input name="amount" required inputMode="decimal" maxLength={40} autoComplete="off" placeholder="50,000" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      <label>Date received<input type="date" name="paidOn" required max={today} defaultValue={v.paidOn ?? today} /></label>
      {method === "bank" && <label>UTR or cheque number from your bank<input name="reference" required minLength={4} maxLength={60} autoComplete="off" defaultValue={v.reference} /></label>}
      <label>Note, optional<input name="note" maxLength={300} defaultValue={v.note} /></label>
      <p className="balance" aria-live="polite">
        Owed now <b>{inr(owed)}</b>
        {left !== null && paying! > 0 && (left >= 0
          ? <> · This payment <b>{inr(paying!)}</b> · {left ? <>Left after <b>{inr(left)}</b></> : <b>Bill settled</b>}</>
          : <> · This is {inr(-left)} more than the bill owes</>)}
      </p>
      <label className="tick"><input type="checkbox" name="received" required /> {method === "cash" ? "I have this cash" : "I can see this money in our bank account"}. A message or screenshot from the buyer is not enough.</label>
      <button type="submit" disabled={busy}>{busy ? "Saving…" : "Record payment"}</button>
    </form>
  );
}

export function UndoForm({ action, others }: { action: (state: BillState, fd: FormData) => Promise<BillState>; others: string[] }) {
  const [state, submit, busy] = useActionState(action, {});
  return (
    <details>
      <summary>Undo this payment</summary>
      <form action={submit} className="undo" key={JSON.stringify(state)}>
        {state.error && <div role="alert" className="banner critical">{state.error}</div>}
        {others.length > 0 && <p className="hint">This also takes the money off {others.join(", ")}.</p>}
        <label>Why<input name="reason" required minLength={3} maxLength={300} placeholder="Cheque bounced" defaultValue={state.values?.reason} /></label>
        <button type="submit" className="ghost" disabled={busy}>{busy ? "Undoing…" : "Undo payment"}</button>
      </form>
    </details>
  );
}
