"use client";
import { useState, useTransition } from "react";
import { contact } from "@/lib/contactAction";
import { Icon } from "@/components/Icon";
import { useLabels } from "@/components/LabelsProvider";

type Channel = "call" | "whatsapp";

/** Keep contact destinations off the rendered page and check the task again on every click. */
export function ContactButton({ id, channel, label, compact }: {
  id: number | string; channel: Channel; label: string; compact?: boolean;
}) {
  const { t } = useLabels();
  const [pending, start] = useTransition();
  const [blocked, setBlocked] = useState(false);
  return <>
    <button type="button" aria-label={label} className={compact ? "call-btn" : channel === "call" ? "ghost" : ""}
      disabled={pending || blocked} onClick={() => {
        // Opened during the click, because browsers block a tab that opens after the check.
        const tab = channel === "whatsapp" ? window.open("", "_blank") : null;
        if (tab) tab.opener = null;
        start(async () => {
          const url = await contact(id, channel).catch(() => null);
          if (url && (channel === "call" ? /^tel:\+?\d+$/.test(url) : url.startsWith("https://wa.me/"))) {
            (tab ?? window).location.assign(url);
          } else { tab?.close(); setBlocked(true); }
        });
      }}>{compact ? <Icon name="phone" size={16}/> : pending ? t("Working…") : label}</button>
    {blocked && <span role="alert">{t("Contact unavailable. Refresh to check the latest details.")}</span>}
  </>;
}
