import type { Metadata } from "next";
import Link from "next/link";
import { IMPORT_HELP } from "@/lib/help";
import type { PublicKey } from "@/lib/i18nPublic";
import { localize } from "@/lib/i18n";
import { getPublicLabels } from "@/lib/lang";

export const metadata: Metadata = { title: "Help · Rinmukti" };

/** The ids are linked from the upload, reminder and payment pages. */
const ARTICLES: Array<{ id: string; title: PublicKey; lead?: PublicKey; steps: PublicKey[]; ordered?: boolean }> = [
  { id: "import", title: "A row in my file was left out", lead: "The other rows are fine. Only this one needs fixing.", ordered: true, steps: [
    "Note the row number and the reason shown beside it.",
    "Open your own file, go to that row and correct it. Use the table below.",
    "Save the file and upload the whole file again. Bills already saved are not counted twice."] },
  { id: "reminder", title: "A reminder failed or I am not sure it arrived", lead: "Open Payments & reminders, then See all. Each reminder shows what happened and the next safe step.", steps: [
    "It says Not delivered: ask the buyer for the right address and save it on their page.",
    "It says Not sure it was sent: ask the buyer before sending another. It is never sent again by itself.",
    "It says Simulated: nobody received it. Call the buyer, or send the message from your own phone.",
    "If the bill is paid, disputed or promised, no reminder is needed."] },
  { id: "payment", title: "A buyer says they paid, but the bill is open", lead: "The bill is still open and nothing is lost. A screenshot is not enough to close it.", steps: [
    "Paid through the link: wait a few minutes. The bill closes by itself when the payment company confirms.",
    "Paid by bank transfer: check your bank account first. Then match your bank statement, or open the bill and record the payment.",
    "Paid in cash: open the bill and record the payment.",
    "Recorded by mistake: open the bill and undo the payment. The amount owed goes back."] },
  { id: "sign-in", title: "I cannot sign in", steps: [
    "If you joined a team, enter your mobile number as well as the business code and your PIN.",
    "Forgot your PIN: the person who registered uses the recovery code. Everyone else asks an owner for a new starter PIN.",
    "After several wrong PINs, wait 10 minutes."] },
  { id: "practice", title: "Is it real or practice?", steps: [
    "Anything marked Simulated or Practice reached nobody and moved no money.",
    "The sample on the public page is separate. It never touches a real business."] },
];

export default async function HelpPage() {
  const { lang, t } = await getPublicLabels();
  return <div className="help">
    <div className="help-side">
      <h1>{t("Help")}</h1>
      <p>{t("Short answers for when something does not go as expected.")}</p>
      <nav aria-label={t("On this page")}><ul>{ARTICLES.map((a) => <li key={a.id}><a href={`#${a.id}`}>{t(a.title)}</a></li>)}</ul></nav>
      <Link className="button ghost" href="/sample">{t("Try a sample business")}</Link>
    </div>
    <div>{ARTICLES.map((a) => {
      const List = a.ordered ? "ol" : "ul";
      return <article key={a.id} id={a.id}>
        <h2>{t(a.title)}</h2>
        {a.lead && <p>{t(a.lead)}</p>}
        <List>{a.steps.map((s) => <li key={s}>{t(s)}</li>)}</List>
        {a.id === "import" && <table>
          <thead><tr><th>{t("The message says")}</th><th>{t("What to do")}</th></tr></thead>
          <tbody>{IMPORT_HELP.map((h) => <tr key={h.says}><td>{localize(h.says, lang)}</td><td>{t(h.fix)}</td></tr>)}</tbody>
        </table>}
      </article>;
    })}</div>
  </div>;
}
