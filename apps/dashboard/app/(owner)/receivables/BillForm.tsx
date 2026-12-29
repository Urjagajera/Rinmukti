"use client";
import { useActionState, useState } from "react";
import { PickOne } from "@/components/Picker";
import { translator, type Lang } from "@/lib/i18n";
import type { BillState } from "./actions";

type Buyer = { code: string; name: string; preferredDays?: number | null };

/** One form for a new bill (with buyers) and for a correction (with a reason). */
export function BillForm({ action, initial, buyers, submission, creditDays, lang }: {
  lang: Lang;
  action: (state: BillState, fd: FormData) => Promise<BillState>;
  initial: Record<string, string>;
  buyers?: Buyer[];
  submission?: string;
  /** Usual credit days, when a missing due date can be worked out. */
  creditDays?: number | null;
}) {
  const t = translator(lang);
  const [state, submit, busy] = useActionState(action, {});
  const value = (key: string) => state.values?.[key] ?? initial[key] ?? "";
  const [picked, setPicked] = useState(buyers?.length ? initial.buyerCode ?? "" : "+");
  const days = buyers?.find(b => b.code === picked)?.preferredDays ?? creditDays;
  return (
    // The key puts typed values back after an error, because the browser clears the form when it is sent.
    <form action={submit} className="card bill-form" key={JSON.stringify(state.values ?? {})}>
      {submission && <input type="hidden" name="submission" value={submission} />}
      {state.error && <div role="alert" className="banner critical">{state.error}</div>}
      {buyers && <>
        {buyers.length > 0 && <div className="wide"><PickOne name="buyerCode" legend={t("Buyer")} label={t("Search buyer or code")} value={picked} onChange={setPicked}
          items={[{ id: "+", name: t("Someone new"), lines: [t("Add their name and phone below")] }, ...buyers.map((b) => ({ id: b.code, name: b.name, lines: [b.code] }))]}/></div>}
        {picked === "+" && <>
          <label>{t("Buyer’s business name")}<input name="newName" required minLength={2} maxLength={200} autoComplete="off" defaultValue={value("newName")} /></label>
          <label>{t("Their phone, optional")}<input name="newPhone" type="tel" maxLength={20} autoComplete="off" placeholder={t("10-digit number")} defaultValue={value("newPhone")} /></label>
        </>}
        <label>{t("Bill number")}<input name="number" required maxLength={60} autoComplete="off" defaultValue={value("number")} /></label>
      </>}
      <label>{t("Bill date")}<input type="date" name="invoiceDate" required defaultValue={value("invoiceDate")} /></label>
      <label>{days != null ? t("Due date, or leave empty for {n} days", { n: days }) : t("Due date")}<input type="date" name="dueDate" required={days == null} defaultValue={value("dueDate")} /></label>
      <label>{t("Bill total (₹)")}<input name="amount" required inputMode="decimal" maxLength={40} autoComplete="off" placeholder="1,25,000" defaultValue={value("amount")} /></label>
      {buyers
        ? <label>{t("Already received (₹), optional")}<input name="received" inputMode="decimal" maxLength={40} autoComplete="off" defaultValue={value("received")} /></label>
        : <label>{t("Why it is changing")}<input name="reason" required minLength={3} maxLength={300} defaultValue={value("reason")} /></label>}
      <button type="submit" disabled={busy}>{busy ? t("Saving…") : buyers ? t("Save bill") : t("Save correction")}</button>
    </form>
  );
}
