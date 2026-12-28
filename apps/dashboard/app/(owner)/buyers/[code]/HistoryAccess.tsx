"use client";
import { useLabels } from "@/components/LabelsProvider";
import { rich } from "@/lib/rich";
import { useState, useTransition } from "react";
import { ist } from "@/lib/format";
import type { BuyerAccessRow } from "../../../../../../packages/db/src/buyerAccess";

export interface MadeCode { code: string; link: string; expiresAt: string; businessName: string }

/** The buyer needs the link and the code. They are shown apart, so one forwarded message does not give both away. */
export function HistoryAccess({ buyer, access, make, end }: {
  buyer: string; access: BuyerAccessRow[]; make: () => Promise<{ made?: MadeCode; error?: string }>; end: (id: number) => Promise<{ error?: string }>;
}) {
  const { t, say } = useLabels();
  const [made, setMade] = useState<MadeCode | null>(null);
  const [note, setSay] = useState("");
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
  const message = made && `${t("Your account with {business}: {link}", { business: made.businessName, link: made.link })}\n${t("Ask us for the code.")}`;
  return <details className="contact" open={made || note ? true : undefined}>
    <summary>{t("Let {buyer} open their account page", { buyer })}</summary>
    <div className="invite">
      <p className="hint">{t("They need a code as well as their link, because a link can be forwarded. A code works once, for 3 days, and opens their account for 24 hours: past bills and payments, how they pay, their details and language. They never see scores, notes or your team.")}</p>
      {note && <div role="alert" className="banner critical">{say(note)}</div>}
      {made && message && <div className="invite" role="status">
        <p>{rich(t("Code, shown only now: {link}"), { link: <strong className="code">{made.code}</strong> })}</p>
        <p className="hint">{t("Tell them the code on a call or in person. Works until {expiresAt} IST.", { expiresAt: ist(made.expiresAt) })}</p>
        <label>{t("Link, sent separately")}<input readOnly value={made.link} onFocus={(e) => e.target.select()} /></label>
        <div className="quick">
          <a className="button" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">{t("Send link on WhatsApp")}</a>
          <button type="button" className="ghost" onClick={() => navigator.clipboard.writeText(message).then(() => setSay(""), () => setSay("Could not copy. Select the link and copy it."))}>{t("Copy link message")}</button>
        </div>
      </div>}
      <div><button type="button" className="ghost" disabled={busy} onClick={() => act(make)}>{busy ? t("Working…") : made ? t("Make another code") : t("Make a code")}</button></div>
      {access.length > 0 && <ul className="devices">{access.map((a) => <li key={a.id}>
        <div><strong>{a.openedAt ? t("Account open on a device") : t("Code not used yet")}</strong>
          <p className="hint">{t(a.sentBy === "email" ? "Code sent to their email · {x} · until {until} IST" : "Code from your business · {x} · until {until} IST", { x: a.openedAt ? t("opened {openedAt} IST", { openedAt: ist(a.openedAt) }) : t("made {createdAt} IST", { createdAt: ist(a.createdAt) }), until: ist(a.until) })}</p></div>
        <button type="button" className="ghost" disabled={busy} onClick={() => act(() => end(a.id))}>{t("End access")}</button>
      </li>)}</ul>}
    </div>
  </details>;
}
