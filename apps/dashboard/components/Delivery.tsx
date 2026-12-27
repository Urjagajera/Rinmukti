import Link from "next/link";
import { Advice } from "@/components/Advice";
import { ist } from "@/lib/format";
import { getLabels } from "@/lib/lang";
import { LOCALE, type Key } from "@/lib/i18n";
import { LANG_LABEL, TONE_LABEL } from "@/lib/ownerTypes";
import type { DeliveryRow } from "../../../packages/db/src/deliveries";
import { describeDelivery, describeEvent, type DeliveryGroup } from "../../../packages/core/src/delivery";

export const LEVEL: Record<DeliveryGroup, string> = { scheduled: "off", simulated: "off", sent: "warning", delivered: "good", failed: "critical", unknown: "warning", stopped: "off" };
const CHANNEL: Record<string, Key | "WhatsApp" | "SMS"> = { WHATSAPP: "WhatsApp", EMAIL: "Email", SMS: "SMS", CALL: "Phone call", PLANNED: "Reminder" };
const time = (iso: string | null) => (iso ? `${ist(iso)} IST` : null);

/** One reminder or call: what happened, what to do next, and its full history. */
export async function Delivery({ d, retry }: { d: DeliveryRow; retry?: (fd: FormData) => Promise<void> }) {
  const { lang, t, say } = await getLabels();
  const date = (iso: string) => ist(iso, true, LOCALE[lang]);
  const s = describeDelivery({ ...d, nextAt: time(d.nextAt) });
  return <li>
    <div className="delivery-head">
      <strong><Link href={`/buyers/${encodeURIComponent(d.buyerCode)}`}>{d.buyerName}</Link></strong>
      <span className={`status ${LEVEL[s.group]}`}><span className="dot" aria-hidden />{say(s.label)}</span>
    </div>
    <p className="hint">{[CHANNEL[d.channel] ? t(CHANNEL[d.channel] as Key) : d.channel, d.kind === "planned" ? date(d.at).split(",")[0] : `${date(d.at)} IST`, d.tone && (TONE_LABEL[d.tone] ? t(TONE_LABEL[d.tone]!) : d.tone), d.language && (LANG_LABEL[d.language] ? t(LANG_LABEL[d.language]!) : d.language),
      d.bills.length > 3 ? t("{n} bills", { n: d.bills.length }) : d.bills.join(", ")].filter(Boolean).join(" · ")}</p>
    {s.next && <p className="next"><strong>{t("Next:")}</strong> {say(s.next)}{(s.group === "failed" || s.group === "unknown") && <> <Link href="/help#reminder">{t("Help with this")}</Link></>}</p>}
    {d.advice && <Advice a={d.advice} code={d.buyerCode} bills={d.bills} from={d.at} />}
    {retry && d.canRetry && <form action={retry}><input type="hidden" name="id" value={d.id} /><button className="ghost" type="submit" aria-label={t("Plan the reminder to {name} again", { name: d.buyerName })}>{t("Plan it again")}</button></form>}
    {(d.events.length > 0 || d.body) && <details>
      <summary>{t("What happened")}</summary>
      <ol className="delivery-events">{d.events.map((e, n) => <li key={n}><time dateTime={e.at}>{date(e.at)} IST</time><span>{say(describeEvent(d.kind, e.state, e.note, time(e.nextAt)))}</span></li>)}</ol>
      {d.body && <><p className="hint">{t("Message")}</p><p className="delivery-body" lang={d.language ?? undefined}>{d.body}</p></>}
    </details>}
  </li>;
}
