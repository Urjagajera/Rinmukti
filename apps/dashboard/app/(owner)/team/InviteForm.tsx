"use client";
import { useLabels } from "@/components/LabelsProvider";
import { rich } from "@/lib/rich";
import { useState, useTransition } from "react";
import { ist } from "@/lib/format";
import { ROLES, type Role } from "../../../../../packages/core/src/roles";

export interface Invited { role: Role; code: string; business: string; businessName: string; expiresAt: string }

/** The code is only in this answer. The owner sends it from their own phone; Rinmukti sends nothing. */
export function InviteForm({ invite, suggested }: { invite: (role: string) => Promise<{ invited?: Invited; error?: string }>; suggested?: Role }) {
  const { t, say } = useLabels();
  const [made, setMade] = useState<(Invited & { link: string }) | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const [busy, run] = useTransition();

  if (made) {
    const label = say(ROLES[made.role].label);
    const message = `${t("Join {business} on Rinmukti as {role}: {link}", { business: made.businessName, role: label, link: made.link })}\n${t("It works once, until {when} IST. You choose your own PIN.", { when: ist(made.expiresAt) })}`;
    const copy = () => navigator.clipboard.writeText(message).then(() => setCopied(t("Copied.")), () => setCopied(t("Could not copy. Select the link and copy it.")));
    return <section className="card invite" role="status">
      <h2>{t("Send this {label} invite", { label })}</h2>
      <p className="hint">{t("Shown only now. It works once, until {expiresAt} IST. Send it only to the person it is for.", { expiresAt: ist(made.expiresAt) })}</p>
      <label>{t("Link")}<input readOnly value={made.link} onFocus={(e) => e.target.select()}/></label>
      <p>{rich(t("Or they open {link} on the sign-in page and type business code {link2} and invite code {link3}."), { link: <strong>{t("Join with an invite")}</strong>, link2: <strong>{made.business}</strong>, link3: <strong className="code">{made.code}</strong> })}</p>
      <div className="quick">
        <a className="button" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">WhatsApp</a>
        <a className="button ghost" href={`mailto:?subject=${encodeURIComponent(t("Join {business} on Rinmukti", { business: made.businessName }))}&body=${encodeURIComponent(message)}`}>{t("Email")}</a>
        <button type="button" className="ghost" onClick={copy}>{t("Copy")}</button>
        <button type="button" className="ghost" onClick={() => { setMade(null); setCopied(""); }}>{t("Done")}</button>
      </div>
      {copied && <p className="hint">{copied}</p>}
    </section>;
  }
  return <form className="card invite" onSubmit={(e) => {
    e.preventDefault();
    const role = String(new FormData(e.currentTarget).get("role"));
    run(async () => {
      setError("");
      try {
        const r = await invite(role);
        if (r.invited) setMade({ ...r.invited, link: `${window.location.origin}/join#${r.invited.business}.${r.invited.code}` });
        else setError(r.error ?? t("Try again."));
      } catch {
        setError(t("The connection was lost. Look for the invite below before making another."));
      }
    });
  }}>
    <h2>{t("Invite someone")}</h2>
    {error && <div role="alert" className="banner critical">{say(error)}</div>}
    <div className="team-form">
      <label>{t("Role")}<select name="role" required defaultValue={suggested ?? ""}>
        <option value="" disabled>{t("Choose a role")}</option>
        {Object.entries(ROLES).map(([k, r]) => <option key={k} value={k}>{say(r.label)}</option>)}
      </select></label>
      <button type="submit" disabled={busy}>{busy ? t("Working…") : t("Create invite")}</button>
    </div>
  </form>;
}
