import Link from "next/link";
import { ist } from "@/lib/format";
import { LANG_LABEL, TONE_LABEL } from "@/lib/ownerTypes";
import type { DeliveryRow } from "../../../packages/db/src/deliveries";
import { describeDelivery, describeEvent, type DeliveryGroup } from "../../../packages/core/src/delivery";

export const LEVEL: Record<DeliveryGroup, string> = { scheduled: "off", simulated: "off", sent: "warning", delivered: "good", failed: "critical", unknown: "warning", stopped: "off" };
const CHANNEL: Record<string, string> = { WHATSAPP: "WhatsApp", EMAIL: "Email", SMS: "SMS", CALL: "Phone call", PLANNED: "Reminder" };
const time = (iso: string | null) => (iso ? `${ist(iso)} IST` : null);

/** One reminder or call: what happened, what to do next, and its full history. */
export function Delivery({ d, retry }: { d: DeliveryRow; retry?: (fd: FormData) => Promise<void> }) {
  const s = describeDelivery({ ...d, nextAt: time(d.nextAt) });
  return <li>
    <div className="delivery-head">
      <strong><Link href={`/buyers/${encodeURIComponent(d.buyerCode)}`}>{d.buyerName}</Link></strong>
      <span className={`status ${LEVEL[s.group]}`}><span className="dot" aria-hidden />{s.label}</span>
    </div>
    <p className="hint">{[CHANNEL[d.channel] ?? d.channel, d.kind === "planned" ? ist(d.at).split(",")[0] : time(d.at), d.tone && (TONE_LABEL[d.tone] ?? d.tone), d.language && (LANG_LABEL[d.language] ?? d.language),
      d.bills.length > 3 ? `${d.bills.length} bills` : d.bills.join(", ")].filter(Boolean).join(" · ")}</p>
    {s.next && <p className="next"><strong>Next:</strong> {s.next}{(s.group === "failed" || s.group === "unknown") && <> <Link href="/help#reminder">Help with this</Link></>}</p>}
    {retry && d.canRetry && <form action={retry}><input type="hidden" name="id" value={d.id} /><button className="ghost" type="submit" aria-label={`Plan the reminder to ${d.buyerName} again`}>Plan it again</button></form>}
    {(d.events.length > 0 || d.body) && <details>
      <summary>What happened</summary>
      <ol className="delivery-events">{d.events.map((e, n) => <li key={n}><time dateTime={e.at}>{time(e.at)}</time><span>{describeEvent(d.kind, e.state, e.note, time(e.nextAt))}</span></li>)}</ol>
      {d.body && <><p className="hint">Message</p><p className="delivery-body">{d.body}</p></>}
    </details>}
  </li>;
}
