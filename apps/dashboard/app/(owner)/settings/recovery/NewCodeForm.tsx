"use client";
import { useActionState } from "react";
import { RecoveryCode } from "@/components/AccountForms";
import type { Lang } from "@/lib/i18n";

export interface CodeState { error?: string; recoveryCode?: string }

export function NewCodeForm({ action, lang }: { action: (state: CodeState, fd: FormData) => Promise<CodeState>; lang: Lang }) {
  const [state, submit, busy] = useActionState(action, {});
  if (state.recoveryCode) return <div className="card" style={{ maxWidth: 460 }}><RecoveryCode code={state.recoveryCode} lang={lang} next="/settings"/></div>;
  return <form action={submit} className="card account-form" style={{ maxWidth: 460 }}>
    {state.error && <div role="alert" className="banner critical">{state.error}</div>}
    <label>Your current PIN<input name="pin" type="password" inputMode="numeric" required maxLength={8} autoComplete="current-password"/></label>
    <button type="submit" disabled={busy}>{busy ? "Working…" : "Make a new code"}</button>
  </form>;
}
