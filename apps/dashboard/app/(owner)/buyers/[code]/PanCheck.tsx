"use client";

import { useActionState } from "react";
import { useLabels } from "@/components/LabelsProvider";

export function PanCheck({ check }: { check: (previous: string, fd: FormData) => Promise<string> }) {
  const { t } = useLabels();
  const [result, action, busy] = useActionState(check, "");
  return (
    <details className="contact">
      <summary>{t("Compare PAN with saved GSTIN")}</summary>
      <p className="hint">{t("Only use this if you have a separate PAN to compare. We discard the entry after comparison. This does not verify identity.")}</p>
      <form action={action} className="bill-form" autoComplete="off">
        <label>PAN<input name="pan" type="password" autoComplete="off" required maxLength={10} minLength={10}/></label>
        <button disabled={busy} type="submit">{t("Compare PAN")}</button>
      </form>
      <p role="status">{!busy && result && (result === "match" ? t("PAN matches the saved GSTIN.") :
        result === "mismatch" ? t("PAN differs from the saved GSTIN. Check both documents.") :
        result === "invalid" ? t("Check the PAN format.") : t("Comparison unavailable. Check the saved GSTIN and try again."))}</p>
    </details>
  );
}
