import Link from "next/link";
import { Status } from "@/components/charts";
import { day } from "@/components/owner";
import { ist } from "@/lib/format";
import { LOCALE, type Key } from "@/lib/i18n";
import { getLabels } from "@/lib/lang";
import type { ContactAdvice } from "../../../packages/db/src/contactAdvice";
import { approachFor, type Approach, type Hold, type ReplyKind } from "../../../packages/core/src/contactAdvice";

const LEAD: Record<Approach, [Key, "good" | "warning" | "critical" | "off"]> = {
  stopped: ["Send nothing", "critical"], held: ["Wait", "off"], unsure: ["Check the last message first", "warning"], reply: ["Answer them first", "warning"],
  missed: ["Talk to them yourself", "warning"], limited: ["Not enough history to advise", "off"], gentle: ["Go gently, this is their first delay", "good"], usual: ["Follow up as usual", "off"],
};
const REPLY: Record<ReplyKind, Key> = {
  paid_claim: "On {date} they said they already paid. Check your receipts before you write again.",
  dispute: "On {date} they said something is wrong with a bill. Find out what before you write again.",
  callback: "On {date} they asked for a call back.", human: "On {date} they asked to speak to a person.",
  plan: "On {date} they asked to pay in installments, and wait for your answer.",
};
const HOLD: Record<Hold["kind"], Key> = {
  proof: "Leave out {bill}. Check the payment proof received on {date}.",
  dispute: "Leave out {bill}: disputed since {date}.", promise: "Leave out {bill}: promised by {date}.", plan: "Leave out {bill}: next installment on {date}.",
};

/** M79: how to approach this buyer now, and the records that say so. For the owner's eyes only. */
export async function Advice({ a, code, bills, from = "" }: {
  a: ContactAdvice; code: string; bills: string[];
  /** The day a planned reminder goes out. A limit that ends before then does not matter. */
  from?: string;
}) {
  const { lang, t } = await getLabels();
  const approach = approachFor(a, bills);
  const [lead, level] = LEAD[approach];
  const on = (iso: string) => day(iso, lang);
  const buyer = `/buyers/${encodeURIComponent(code)}`;
  const why = {
    stopped: t("They asked you to stop reminders."),
    held: null,
    unsure: a.last && t("The one from {date} may have arrived. Ask them, or look at the reminder history.", { date: on(a.last.on) }),
    reply: a.reply && t(REPLY[a.reply.kind], { date: on(a.reply.on) }),
    missed: t("They missed {n} promised dates in 90 days. Read their record before you call.", { n: a.missedDates }),
    limited: a.paidBills === 0 ? t("No bill paid in the last year.") : t(a.paidBills === 1 ? "Only 1 bill paid in the last year." : "Only {n} bills paid in the last year.", { n: a.paidBills }),
    gentle: t("They paid {n} bills in the last year, none of them late.", { n: a.paidBills }),
    usual: a.lateBills === 0 ? t("They paid {n} bills in the last year, none of them late.", { n: a.paidBills }) : t("They paid {late} of {n} bills late in the last year.", { late: a.lateBills, n: a.paidBills }),
  }[approach];
  const wait = a.nextAllowed && a.nextAllowed > from ? ist(a.nextAllowed, true, LOCALE[lang]) : null;
  // A buyer who wrote or asked for a call is waiting for an answer, so the limit on reminders does not hide that.
  const waiting = approach !== "stopped" && (a.paused || (wait && approach !== "reply"));
  return <div className="advice">
    <Status level={waiting ? "warning" : level}>{t(waiting ? "Wait" : lead)}</Status>
    <p>{why}{approach === "unsure" && <> <Link href={`/activity/reminders?q=${encodeURIComponent(code)}`}>{t("Reminder history")}</Link></>}
      {approach === "missed" && <> <Link href={buyer}>{t("Open their record")}</Link></>}
      {approach === "reply" && a.reply?.kind === "plan" && <> <Link href="/installments">{t("Answer the request")}</Link></>}</p>
    {a.paused && <p>{t("Contact paused. Check setup or recovery status.")}</p>}
    {a.holds.map((h) => <p key={h.bill + h.kind}>{t(HOLD[h.kind], { bill: h.bill, date: on(h.on) })}</p>)}
    {approach !== "stopped" && <p className="hint">
      {!a.hasPhone ? t("No phone number saved.") : <>
        {t(a.whatsappOptIn ? "WhatsApp consent recorded" : "No WhatsApp consent")} · {" "}
        {t(a.voiceStopped ? "Buyer stopped calls" : "Confirm permission before calling")}
      </>}
    </p>}
    {approach !== "stopped" && approach !== "held" && <p className="hint">{t(
      approach === "gentle" ? "Tone: gentle reminder" :
      approach === "usual" ? "Tone: polite and direct" : "Tone: ask a question and listen first"
    )}</p>}
    <p className="hint">{a.contacts === 0 ? t("No reminder or call in the last 7 days.") : t(a.contacts === 1 ? "1 reminder or call in the last 7 days, on {date}." : "{n} reminders or calls in the last 7 days, the last on {date}.", { n: a.contacts, date: on(a.last!.on) })}
      {approach !== "stopped" && !a.paused && wait && ` ${t(a.limitReached ? "That is your limit. The next one can go out from {when}." : "Outside your contact hours. The next one can go out from {when}.", { when: wait })}`}</p>
  </div>;
}
