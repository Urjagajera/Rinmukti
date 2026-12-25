"use client";
import { useActionState, useState } from "react";
import { parseLooseAmount } from "../../../../../packages/core/src/tableImport";
import { inrExact as inr } from "@/lib/format";
import { translator, type Lang } from "@/lib/i18n";
import type { BillState, PaymentState } from "./actions";

/** Cash, or money seen in the bank account, for one bill. Shows the balance before and after while typing. */
export function PaymentForm({ action, owed, today, submission, lang }: {
  lang: Lang;
  action: (state: PaymentState, fd: FormData) => Promise<PaymentState>; owed: number; today: string; submission: string;
}) {
  const t = translator(lang);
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
        <p>{state.question} {t("If this is the same money, do not record it again.")}</p>
        <label className="tick"><input type="checkbox" name="separate" required /> {t("This is a different payment")}</label>
      </div>}
      <label>{t("How it came")}
        <select name="method" value={method} onChange={(e) => setMethod(e.target.value)}>
          <option value="cash">{t("Cash")}</option>
          <option value="bank">{t("Bank transfer or cheque")}</option>
        </select>
      </label>
      <label>{t("Amount received (₹)")}<input name="amount" required inputMode="decimal" maxLength={40} autoComplete="off" placeholder="50,000" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      <label>{t("Date received")}<input type="date" name="paidOn" required max={today} defaultValue={v.paidOn ?? today} /></label>
      {method === "bank" && <label>{t("UTR or cheque number from your bank")}<input name="reference" required minLength={4} maxLength={60} autoComplete="off" defaultValue={v.reference} /></label>}
      <label>{t("Note, optional")}<input name="note" maxLength={300} defaultValue={v.note} /></label>
      <p className="balance" aria-live="polite">
        {t("Owed now")} <b>{inr(owed)}</b>
        {left !== null && paying! > 0 && (left >= 0
          ? <> · {t("This payment")} <b>{inr(paying!)}</b> · {left ? <>{t("Left after")} <b>{inr(left)}</b></> : <b>{t("Bill settled")}</b>}</>
          : <> · {t("This is {amount} more than the bill owes", { amount: inr(-left) })}</>)}
      </p>
      <label className="tick"><input type="checkbox" name="received" required /> {t(method === "cash" ? "I have this cash. A message or screenshot from the buyer is not enough." : "I can see this money in our bank account. A message or screenshot from the buyer is not enough.")}</label>
      <button type="submit" disabled={busy}>{busy ? t("Saving…") : t("Record payment")}</button>
    </form>
  );
}

export function UndoForm({ action, others, lang }: { lang: Lang; action: (state: BillState, fd: FormData) => Promise<BillState>; others: string[] }) {
  const t = translator(lang);
  const [state, submit, busy] = useActionState(action, {});
  return (
    <details>
      <summary>{t("Undo this payment")}</summary>
      <form action={submit} className="undo" key={JSON.stringify(state)}>
        {state.error && <div role="alert" className="banner critical">{state.error}</div>}
        {others.length > 0 && <p className="hint">{t("This also takes the money off {bills}.", { bills: others.join(", ") })}</p>}
        <label>{t("Why")}<input name="reason" required minLength={3} maxLength={300} placeholder={t("Cheque bounced")} defaultValue={state.values?.reason} /></label>
        <button type="submit" className="ghost" disabled={busy}>{busy ? t("Undoing…") : t("Undo payment")}</button>
      </form>
    </details>
  );
}
