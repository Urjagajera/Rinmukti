import Link from "next/link";
import { Only } from "@/components/Only";
import { StatementForm } from "./StatementForm";

export default function StatementPage() {
  return (
    <>
      <p className="crumb"><Link href="/activity">Payments and reminders</Link> / Bank statement</p>
      <div className="topbar"><div>
        <h1>Match a bank statement</h1>
        <p className="sub">Download your statement as Excel or CSV from net banking. We suggest which bill each deposit paid, and nothing is saved until you confirm. <a download href="/samples/bank-statement.csv">See an example</a></p>
      </div></div>
      <Only may="bills" locked><StatementForm /></Only>
    </>
  );
}
