"use client";
import { useState, useTransition } from "react";
import { ist } from "@/lib/format";
import { ROLES, type Role } from "../../../../../packages/core/src/roles";

export interface Invited { role: Role; code: string; business: string; businessName: string; expiresAt: string }

/** The code is only in this answer. The owner sends it from their own phone; Rinmukti sends nothing. */
export function InviteForm({ invite, suggested }: { invite: (role: string) => Promise<{ invited?: Invited; error?: string }>; suggested?: Role }) {
  const [made, setMade] = useState<(Invited & { link: string }) | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const [busy, run] = useTransition();

  if (made) {
    const { label } = ROLES[made.role];
    const message = `Join ${made.businessName} on Rinmukti as ${label}: ${made.link}\nIt works once, until ${ist(made.expiresAt)} IST. You choose your own PIN.`;
    const copy = () => navigator.clipboard.writeText(message).then(() => setCopied("Copied."), () => setCopied("Could not copy. Select the link and copy it."));
    return <section className="card invite" role="status">
      <h2>Send this {label} invite</h2>
      <p className="hint">Shown only now. It works once, until {ist(made.expiresAt)} IST. Send it only to the person it is for.</p>
      <label>Link<input readOnly value={made.link} onFocus={(e) => e.target.select()}/></label>
      <p>Or they open <strong>Join with an invite</strong> on the sign-in page and type business code <strong>{made.business}</strong> and invite code <strong className="code">{made.code}</strong>.</p>
      <div className="quick">
        <a className="button" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">WhatsApp</a>
        <a className="button ghost" href={`mailto:?subject=${encodeURIComponent(`Join ${made.businessName} on Rinmukti`)}&body=${encodeURIComponent(message)}`}>Email</a>
        <button type="button" className="ghost" onClick={copy}>Copy</button>
        <button type="button" className="ghost" onClick={() => { setMade(null); setCopied(""); }}>Done</button>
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
        else setError(r.error ?? "Try again.");
      } catch {
        setError("The connection was lost. Look for the invite below before making another.");
      }
    });
  }}>
    <h2>Invite someone</h2>
    {error && <div role="alert" className="banner critical">{error}</div>}
    <div className="team-form">
      <label>Role<select name="role" required defaultValue={suggested ?? ""}>
        <option value="" disabled>Choose a role</option>
        {Object.entries(ROLES).map(([k, r]) => <option key={k} value={k}>{r.label}</option>)}
      </select></label>
      <button type="submit" disabled={busy}>{busy ? "Working…" : "Create invite"}</button>
    </div>
  </form>;
}
