import Link from "next/link";
import { BandStatus, day, dueText } from "@/components/owner";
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
        className="pill"
        aria-current={active ? "page" : undefined}
        style={active ? { borderColor: "var(--brand)", color: "var(--text)", fontWeight: 600 } : undefined}
      >
        {label}
      </Link>
    );
  };

  return (
    <>
      <div className="topbar">
        <div>
          <h1>Who owes what</h1>
          <p className="sub">
            Open invoices, most likely to be late first · {items.length} shown, {inr(shown)} of {inr(summary.outstanding)} owed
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

      <div className="card scroll-x">
        <table>
          <thead>
            <tr>
              <th>Invoice</th>
              <th>Buyer</th>
              <th className="num">Owed</th>
              <th>Due</th>
              <th>Risk</th>
              <th>Why</th>
              <th>Expected</th>
              <th>Rights</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.invoiceId}>
                <td>
                  {i.invoiceNumber}
                  <div className="hint">{i.promisedOn ? `Promised by ${day(i.promisedOn)}` : (STATUS_LABEL[i.status] ?? i.status)}</div>
                </td>
                <td>
                  <Link href={`/receivables?buyer=${encodeURIComponent(i.buyerCode)}`}>{i.buyerName}</Link>
                  <div className="hint">{i.buyerCity}</div>
                </td>
                <td className="num">{inr(i.outstanding)}</td>
                <td style={{ whiteSpace: "nowrap" }}>
                  {day(i.dueDate)}
                  <div className="hint">{dueText(i.daysToDue)}</div>
                </td>
                <td>
                  <BandStatus band={i.band} />
                  <div className="hint">score {i.score.toFixed(0)} / 100</div>
                </td>
                <td style={{ maxWidth: 320 }}>
                  <span className="hint" style={{ color: "var(--text-2)" }}>
                    {i.reasons.slice(0, 3).map((r) => r.text).join("; ") || "—"}
                  </span>
                </td>
                <td style={{ whiteSpace: "nowrap" }}>{day(i.expectedPayDate)}</td>
                <td className="hint" style={{ maxWidth: 200 }}>
                  {i.statutoryDueDate ? `MSMED limit ${day(i.statutoryDueDate)}` : "MSMED does not apply"}
                  {i.s43bhApplies && <div>s.37(2)(g), earlier 43B(h): buyer&apos;s tax deduction waits for payment</div>}
                </td>
              </tr>
            ))}
            {items.length === 0 && (
              <tr>
                <td colSpan={8} className="hint">
                  No open invoices here.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
