import { getLabels } from "@/lib/lang";
import { rich } from "@/lib/rich";
import Link from "next/link";
import { Only } from "@/components/Only";
import { StatementForm } from "./StatementForm";

export default async function StatementPage() {
  const { t } = await getLabels();
  return (
    <>
      <p className="crumb">{rich(t("{link} / Bank statement"), { link: <Link href="/activity">{t("Payments and reminders")}</Link> })}</p>
      <div className="topbar"><div>
        <h1>{t("Match a bank statement")}</h1>
        <p className="sub">{rich(t("Download your statement as Excel or CSV from net banking. We suggest which bill each deposit paid, and nothing is saved until you confirm. {link}"), { link: <a download href="/samples/bank-statement.csv">{t("See an example")}</a> })}</p>
      </div></div>
      <Only may="bills" locked><StatementForm /></Only>
    </>
  );
}
