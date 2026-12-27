import type { Metadata } from "next";
import Link from "next/link";
import { Scene } from "@/components/scene/Scene";
import { TruckLink } from "@/components/TruckLink";
import { API_URL } from "@/lib/api";
import { inr, istToday } from "@/lib/format";
import type { PublicKey } from "@/lib/i18nPublic";
import { getPublicLabels } from "@/lib/lang";
import { SAMPLE_BUYERS, SAMPLE_NUMBERS, sampleDueOn, sampleForecast } from "@/lib/sample";
import { EndScene } from "./EndScene";
import { Story } from "./Story";
import css from "./welcome.module.css";

export const metadata: Metadata = { title: "Rinmukti: see the day your cash falls short, and who can fix it" };

const RULES: Array<[PublicKey, PublicKey]> = [
  ["Only in working hours", "10 in the morning to 7 in the evening, Monday to Saturday. You can change this."],
  ["One message a day, three a week", "That’s the most any buyer gets, however many bills they owe."],
  ["A promise is respected", "When a buyer picks a date to pay, reminders wait until that date."],
  ["Stop means stop", "If a buyer asks for no more messages, none are sent."],
];
const HONEST: Array<[PublicKey, PublicKey]> = [
  ["With your own bills", "Files from Tally, Zoho Books or Excel, late-payment estimates, cash forecast, bank statement matching, buyer statements and team sign-ins."],
  ["After it is set up", "Reminder emails, phone calls and online payments need outside services. Until those are connected, they run as practice."],
  ["Practice only", "SMS and WhatsApp messages are written and saved, but not sent."],
];

export default async function WelcomePage() {
  const { lang, t, date } = await getPublicLabels();
  const today = istToday();
  const missing = inr(sampleForecast(today, []).shortfall!.missing);
  const open = await fetch(`${API_URL}/api/owner/register`, { cache: "no-store", signal: AbortSignal.timeout(3000) })
    .then(async (r) => r.ok && ((await r.json()) as { open: boolean }).open).catch(() => false);
  // Headings as Tally writes them in its list of unpaid bills. The import knows all four.
  const columns: Array<[string, string[], PublicKey]> = [
    ["Party's Name", SAMPLE_BUYERS.map((b) => b.name), "Buyer"], ["Ref. No.", SAMPLE_BUYERS.map((b) => b.bill), "Bill number"],
    ["Pending Amount", SAMPLE_BUYERS.map((b) => inr(b.amount)), "Still to pay"], ["Due on", SAMPLE_BUYERS.map((b) => date(sampleDueOn(today, b.id))), "Due date"],
  ];
  const own = open ? { href: "/register", text: t("Register a business") } : { href: "/login", text: t("Sign in") };
  const ways = <div className={css.ways}>
    <TruckLink href="/sample">{t("Try a sample business")}</TruckLink>
    <Link className="button ghost" href={own.href}>{own.text}</Link>
  </div>;
  return <div className={css.page}>
    <section className={css.hero}>
      <div className={css.words}>
        <h1>{t("Your buyers owe you.")}<span>{t("Your bills won’t wait.")}</span></h1>
        <p>{t("Rinmukti finds the day your cash will fall short, and the buyer who can fix it, while there’s still time to ask.")}</p>
        {ways}
      </div>
      <Scene className={css.bridge} gone={[6]} numbers={SAMPLE_NUMBERS} priority arrive>
        <p className={css.call}><b>{missing}</b>{t("missing")}</p>
      </Scene>
    </section>
    <Story key={lang} lang={lang} date={today}/>
    <section className={css.part}>
      <h2>{t("It follows up for you, and never hounds anyone.")}</h2>
      <dl>{RULES.map(([q, a]) => <div key={q}><dt>{t(q)}</dt><dd>{t(a)}</dd></div>)}</dl>
    </section>
    <section className={`${css.part} ${css.file}`}>
      <div><h2>{t("Bring the file you already have.")}</h2><p>{t("Export from Tally or upload your Excel sheet. Rinmukti matches the columns, and you check them before anything is saved.")}</p>
        <div className={css.ways}><Link className="button" href={own.href}>{own.text}</Link></div></div>
      <dl className={css.map}>{columns.map(([theirs, values, ours]) => <div key={ours}><dt>{theirs}</dt><dd><span>{values.join("  ")}</span><b>{t(ours)}</b></dd></div>)}</dl>
    </section>
    <section className={css.part}>
      <h2>{t("What works today")}</h2>
      <dl>{HONEST.map(([q, a]) => <div key={q}><dt>{t(q)}</dt><dd>{t(a)}</dd></div>)}</dl>
      <p className={css.note}>{t("All names and amounts on this page are made up.")}</p>
    </section>
    <section className={css.end}>
      <div className={css.words}><h2>{t("See what next Saturday looks like.")}</h2><p>{t("No account needed. Nobody is contacted.")}</p>{ways}</div>
      <EndScene className={css.whole}/>
    </section>
  </div>;
}
