"use client";
import { useState, useTransition } from "react";
import { ist } from "@/lib/format";
import type { BuyerAccessRow } from "../../../../../../packages/db/src/buyerAccess";

export interface MadeCode { code: string; link: string; expiresAt: string; businessName: string }

/** The buyer needs the link and the code. They are shown apart, so one forwarded message does not give both away. */
export function HistoryAccess({ buyer, access, make, end }: {
  buyer: string; access: BuyerAccessRow[]; make: () => Promise<{ made?: MadeCode; error?: string }>; end: (id: number) => Promise<{ error?: string }>;
}) {
  const [made, setMade] = useState<MadeCode | null>(null);
  const [say, setSay] = useState("");
  const [busy, run] = useTransition();
  const act = (work: () => Promise<{ made?: MadeCode; error?: string }>) => run(async () => {
    setSay("");
    try {
      const r = await work();
      if (r.error) setSay(r.error);
      setMade(r.made ?? null);
    } catch {
      setSay("The connection was lost. Try again.");
    }
  });
  const message = made && `See your bills and payments with ${made.businessName}: ${made.link}\nAsk us for the code.`;
  return <details className="contact" open={made || say ? true : undefined}>
    <summary>Let {buyer} see their past bills and payments</summary>
    <div className="invite">
      <p className="hint">They need a code as well as their link, because a link can be forwarded. A code works once, for 3 days, and opens their history for 24 hours. They never see scores, notes or your team.</p>
      {say && <div role="alert" className="banner critical">{say}</div>}
      {made && message && <div className="invite" role="status">
        <p>Code, shown only now: <strong className="code">{made.code}</strong></p>
        <p className="hint">Tell them the code on a call or in person. Works until {ist(made.expiresAt)} IST.</p>
        <label>Link, sent separately<input readOnly value={made.link} onFocus={(e) => e.target.select()} /></label>
        <div className="quick">
          <a className="button" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">Send link on WhatsApp</a>
          <button type="button" className="ghost" onClick={() => navigator.clipboard.writeText(message).then(() => setSay(""), () => setSay("Could not copy. Select the link and copy it."))}>Copy link message</button>
        </div>
      </div>}
      <div><button type="button" className="ghost" disabled={busy} onClick={() => act(make)}>{busy ? "Working…" : made ? "Make another code" : "Make a code"}</button></div>
      {access.length > 0 && <ul className="devices">{access.map((a) => <li key={a.id}>
        <div><strong>{a.openedAt ? "History open on a device" : "Code not used yet"}</strong>
          <p className="hint">{a.sentBy === "email" ? "Code sent to their email" : "Code from your business"} · {a.openedAt ? `opened ${ist(a.openedAt)} IST` : `made ${ist(a.createdAt)} IST`} · until {ist(a.until)} IST</p></div>
        <button type="button" className="ghost" disabled={busy} onClick={() => act(() => end(a.id))}>End access</button>
      </li>)}</ul>}
    </div>
  </details>;
}
