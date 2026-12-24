import Link from "next/link";
import { BandStatus, day, DueTag } from "@/components/owner";
import { inr } from "@/lib/format";
import { ownerGet } from "@/lib/ownerApi";
import type { Band, Receivable, ReceivablesSummary } from "@/lib/ownerTypes";

const STATUS_LABEL: Record<string, string> = {
  open: "Open",
  part_paid: "Part paid",
  promise_to_pay: "Promised",
  disputed: "Disputed",
};

export default async function ReceivablesPage({ searchParams }: { searchParams: Promise<{ band?: string; buyer?: string }> }) {
  const sp = await searchParams;
  const band = (["HIGH", "MEDIUM", "LOW"] as const).find((b) => b === sp.band?.toUpperCase());
  const buyer = sp.buyer && /^[A-Za-z0-9_-]{1,30}$/.test(sp.buyer) ? sp.buyer.toUpperCase() : undefined;
  const q = new URLSearchParams();
  if (band) q.set("band", band);
  if (buyer) q.set("buyer", buyer);
  const { items, summary } = await ownerGet<{ items: Receivable[]; summary: ReceivablesSummary }>(
    `/api/owner/receivables${q.size ? `?${q}` : ""}`,
  );
  const shown = items.reduce((s, i) => s + i.outstanding, 0);

  const tab = (label: string, value: Band | undefined) => {
    const p = new URLSearchParams();
    if (value) p.set("band", value);
    if (buyer) p.set("buyer", buyer);
    const active = value === band;
    return (
      <Link
        href={`/receivables${p.size ? `?${p}` : ""}`}
        className="choice"
        aria-current={active ? "page" : undefined}
      >
        {label}
      </Link>
    );
  };

  return (
    <>
      <div className="topbar">
        <div>
          <h1>Bills</h1>
          <p className="sub">
            Unpaid bills, most likely to be late first · {items.length} shown, {inr(shown)} of {inr(summary.outstanding)} owed
            {buyer && (
              <>
                {" "}
                · buyer {buyer} <Link href={band ? `/receivables?band=${band}` : "/receivables"}>show all buyers</Link>
              </>
            )}
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {tab("All", undefined)}
          {tab("Likely late", "HIGH")}
          {tab("Watch", "MEDIUM")}
          {tab("On track", "LOW")}
        </div>
      </div>

      <div className="sheet records receivables">
        <table>
          <thead>
            <tr>
              <th>Bill</th>
              <th>Buyer</th>
              <th className="num">Owed</th>
              <th>Due</th>
              <th>Will they pay late?</th>
              <th>Expected</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.invoiceId}>
                <td data-label="Bill">
                  {i.invoiceNumber}
                  <div><Link href={`/recovery?invoice=${i.invoiceId}`}>Recovery file</Link></div>
                  <div className="hint">{i.promisedOn ? `Promised by ${day(i.promisedOn)}` : (STATUS_LABEL[i.status] ?? i.status)}</div>
                </td>
                <td data-label="Buyer">
                  <Link href={`/receivables?buyer=${encodeURIComponent(i.buyerCode)}`}>{i.buyerName}</Link>
                  <div className="hint">{i.buyerCity}</div>
                </td>
                <td data-label="Owed" className="num">{inr(i.outstanding)}</td>
                <td data-label="Due" style={{ whiteSpace: "nowrap" }}>
                  {day(i.dueDate)}
                  <div><DueTag daysToDue={i.daysToDue} /></div>
                </td>
                <td data-label="Payment risk">
                  <BandStatus band={i.band} />
                  <span className="hint"> score {i.score.toFixed(0)} / 100</span>
                  <div className="hint" style={{ maxWidth: 400 }}>{i.reasons.slice(0, 3).map((r) => r.text).join("; ")}</div>
                </td>
                <td data-label="Expected" style={{ whiteSpace: "nowrap" }}>
                  {day(i.expectedPayDate)}
                  <div className="hint">
                    {i.statutoryDueDate ? `Legal limit ${day(i.statutoryDueDate)}` : "No legal limit"}
                    {i.s43bhApplies && " *"}
                  </div>
                </td>
              </tr>
            ))}
            {items.length === 0 && (
              <tr>
                <td colSpan={6} className="hint">
                  No unpaid bills here.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="hint" style={{ marginTop: 12 }}>
        Legal limit: the last day to pay under the MSMED Act (up to 45 days). After it the buyer owes interest.
        {items.some((i) => i.s43bhApplies) &&
          " * The buyer cannot claim this bill as a tax deduction until they pay it (s.37(2)(g), earlier 43B(h))."}
      </p>
    </>
  );
}
