import type { Metadata } from "next";
import Link from "next/link";
import { SampleBillCard } from "@/components/SampleBillCard";
import { API_URL } from "@/lib/api";
import { istToday } from "@/lib/format";
import type { PublicKey } from "@/lib/i18nPublic";
import { getPublicLabels } from "@/lib/lang";
import { sampleBills } from "@/lib/sample";

export const metadata: Metadata = { title: "Rinmukti: know which bills may be paid late" };

const QUESTIONS: Array<[PublicKey, PublicKey]> = [
  ["Who might pay late?", "Rinmukti looks at how this buyer paid earlier bills. It gives its reasons, so you can disagree. It is an estimate, not a promise."],
  ["Who needs a reminder today?", "One message for all of a buyer’s bills, in their language and within the hours you set. A disputed bill is left out."],
  ["How can the buyer settle it?", "They open a link on their phone. They can pay all or part, choose a date, ask for installments or report a problem."],
  ["Am I being paid sooner?", "Rinmukti compares your own bills before and after reminders began. With too few paid bills it says so, instead of showing a number."],
];
const HONEST: Array<[PublicKey, PublicKey]> = [
  ["With your own bills", "Files from Tally, Zoho Books or Excel, late-payment estimates, cash forecast, bank statement matching, buyer statements and team sign-ins."],
  ["After it is set up", "Reminder emails, phone calls and online payments need outside services. Until those are connected, they run as practice."],
  ["Practice only", "SMS and WhatsApp messages are written and saved, but not sent."],
];

export default async function WelcomePage() {
  const { t, date } = await getPublicLabels();
  const bill = sampleBills(istToday())[0]!;
  const open = await fetch(`${API_URL}/api/owner/register`, { cache: "no-store", signal: AbortSignal.timeout(3000) })
    .then(async (r) => r.ok && ((await r.json()) as { open: boolean }).open).catch(() => false);
  return <>
    <section className="intro">
      <div>
        <h1>{t("Know which bills may be paid late, and what to do today.")}</h1>
        <p>{t("For small businesses that sell on credit. Rinmukti shows who owes you, writes a polite reminder and gives your buyer an easy way to pay.")}</p>
        <div className="intro-actions">
          <Link className="button" href="/sample">{t("Try a sample business")}</Link>
          {open && <Link className="button quiet" href="/register">{t("Register a business")}</Link>}
        </div>
        <p className="small">{t("No account needed. Nobody is contacted.")}</p>
      </div>
      <SampleBillCard bill={bill} due={date(bill.dueOn)} t={t}/>
    </section>
    <section className="public-section">
      <h2>{t("One bill, four questions")}</h2>
      <dl className="questions">{QUESTIONS.map(([q, a]) => <div key={q}><dt>{t(q)}</dt><dd>{t(a)}</dd></div>)}</dl>
      <Link className="button" href="/sample">{t("Follow this bill yourself")}</Link>
    </section>
    <section className="public-section">
      <h2>{t("What works today")}</h2>
      <dl className="questions plain">{HONEST.map(([q, a]) => <div key={q}><dt>{t(q)}</dt><dd>{t(a)}</dd></div>)}</dl>
      <p className="hint">{t("All names and amounts on this page are made up.")}</p>
    </section>
  </>;
}
