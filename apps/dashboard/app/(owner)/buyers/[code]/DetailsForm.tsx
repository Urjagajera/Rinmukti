"use client";
import { useActionState } from "react";
import { useLabels } from "@/components/LabelsProvider";
import { LANG_LABEL } from "@/lib/ownerTypes";
import type { BuyerField } from "../../../../../../packages/db/src/buyerDetails";

export type DetailsState = { error?: string; values?: Record<string, string> };

/** The one place where a buyer's details are typed, for a new buyer too. Every other page reads them from here. */
export function DetailsForm({ initial, save, adding }: { adding?: boolean; initial: Record<BuyerField, string | null>; save: (s: DetailsState, f: FormData) => Promise<DetailsState> }) {
  const { t, say } = useLabels();
  const [state, action, busy] = useActionState(save, {});
  const value = (f: BuyerField) => state.values?.[f] ?? initial[f] ?? "";
  return (
    // The key puts typed values back after an error, because the browser clears the form when it is sent.
    <form action={action} className="card bill-form" key={JSON.stringify(state.values ?? initial)}>
      {state.error && <div role="alert" className="banner critical">{state.error}</div>}
      <label>{t("Name")}<input name="name" required minLength={2} maxLength={200} autoComplete="off" defaultValue={value("name")}/></label>
      <label>{t("Contact person")}<input name="contact" maxLength={120} autoComplete="off" defaultValue={value("contact")}/></label>
      <label>{t("Phone")}<input name="phone" type="tel" maxLength={20} autoComplete="off" placeholder={t("10-digit number")} defaultValue={value("phone")}/></label>
      <label>{t("Email")}<input name="email" type="email" maxLength={200} autoComplete="off" defaultValue={value("email")}/></label>
      <label>GSTIN<input name="gstin" maxLength={15} autoComplete="off" autoCapitalize="characters" defaultValue={value("gstin")}/></label>
      <label>{t("City")}<input name="city" maxLength={60} autoComplete="off" defaultValue={value("city")}/></label>
      <label>{t("Language for reminders")}<select name="language" defaultValue={value("language")}>
        {Object.entries(LANG_LABEL).map(([code, label]) => <option key={code} value={code}>{say(label)}</option>)}</select></label>
      <p className="hint" style={{ gridColumn: "1/-1", margin: 0 }}>{adding ? t("Only the name is needed. Without a phone number or email address, reminders wait.") : t("Every page and the next reminder use these. If you correct an email address that was already used, the old payment link stops working and the next reminder has a new one.")}</p>
      <button type="submit" disabled={busy}>{busy ? t("Saving…") : t(adding ? "Add buyer" : "Save details")}</button>
    </form>
  );
}
