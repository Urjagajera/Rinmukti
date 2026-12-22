"use client";
import { useState } from "react";
import Link from "next/link";
import { BalanceChart } from "@/components/BalanceChart";
import { compareCash, type CashWindow, type DelayScope } from "../../../../../packages/core/src/cashScenario";
import css from "./scenario.module.css";

const money = (amount: number) =>
  amount.toLocaleString("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
  });
const date = (s: string) =>
  new Date(s + "T00:00:00Z").toLocaleDateString("en-IN", { timeZone: "UTC", day: "numeric", month: "short" });

export default function Scenario({ data }: { data: CashWindow & { received30: number } }) {
  const [delay, setDelay] = useState(7);
  const [target, setTarget] = useState("all");
  const buyers = [...new Map(data.receipts.map((r) => [r.code, r.buyer]))].sort((a, b) => a[1].localeCompare(b[1]));
  const current = buyers.some(([code]) => "buyer:" + code === target) ? target : target === "high" ? "high" : "all";
  const scope: DelayScope =
    current === "all" || current === "high" ? { kind: current } : { kind: "buyer", code: current.slice(6) };
  const { expected, delayed, ledger, pushedOut, outgoing } = compareCash(data, delay, scope);
  const chart = expected.days.map((d, i) => ({ date: d.date, expected: d.balance, careful: delayed.days[i]!.balance }));
  const shifted = ledger.filter((r) => r.date !== r.delayedOn);
  const first = (s: typeof expected) =>
    s.first ? `${date(s.first.date)} · ${money(s.first.gap)} short` : "No shortfall";
  const rows = [
    ["First shortfall", first(expected), first(delayed)],
    ["Largest shortfall", money(expected.worst.gap), money(delayed.worst.gap)],
    ["Expected receipts", money(expected.total), money(delayed.total)],
    ["Closing balance", money(expected.end), money(delayed.end)],
  ];
  return (
    <section className={"card " + css.box} aria-label="30-day payment delay scenario">
      <div>
        <h2>What if buyers pay late?</h2>
        <p className="sub">
          30 days · {date(data.today)} – {date(data.until)} · End-of-day balances
        </p>
      </div>
      <div className={css.numbers}>
        <div>
          Received in past 30 days<strong>{money(data.received30)}</strong>
        </div>
        <div>
          Opening balance<strong>{money(data.startBalance)}</strong>
        </div>
        <div>
          Payments going out<strong>{money(outgoing)}</strong>
        </div>
      </div>
      <div className={css.controls}>
        <label>
          Delay payments from
          <select value={current} onChange={(e) => setTarget(e.target.value)}>
            <option value="all">All buyers</option>
            <option value="high">High-risk bills only</option>
            {buyers.map(([code, name]) => (
              <option key={code} value={"buyer:" + code}>
                {name} · {code}
              </option>
            ))}
          </select>
        </label>
        <label>
          Delay by {delay} {delay === 1 ? "day" : "days"}
          <input
            aria-label="Delay in days"
            type="range"
            min="0"
            max="30"
            value={delay}
            onChange={(e) => setDelay(Number(e.target.value))}
          />
        </label>
        <button
          className="ghost"
          onClick={() => {
            setDelay(7);
            setTarget("all");
          }}
        >
          Reset
        </button>
      </div>
      <div className={css.callout} role="status">
        <strong>
          {delayed.first
            ? `On ${date(delayed.first.date)}, cash falls ${money(delayed.first.gap)} below your ${money(data.keepAtLeast)} minimum.`
            : `Cash stays at or above ${money(data.keepAtLeast)} for all 30 days.`}
        </strong>
        <div>
          {!ledger.length
            ? "No dated receipts in this period."
            : !shifted.length
              ? "No receipts shifted."
              : pushedOut > 0
                ? `${money(pushedOut)} moves beyond ${date(data.until)}.`
                : "All delayed receipts still arrive within 30 days."}
        </div>
      </div>
      <div className={css.summary}>
        <span />
        <strong>Expected</strong>
        <strong>With delay</strong>
        {rows.flatMap(([label, a, b]) => [
          <span key={label}>{label}</span>,
          <span key={label + "a"}>{a}</span>,
          <span key={label + "b"}>{b}</span>,
        ])}
      </div>
      <BalanceChart days={chart} keepAtLeast={data.keepAtLeast} comparisonLabel={`Delayed by ${delay} days`} />
      <p className="hint">
        Only expected receipts move. Past receipts are shown for reference and are not added again. The preview changes
        no bills or commitments.
      </p>
      <details>
        <summary>Expected receipts ({ledger.length})</summary>
        <div className="scroll-x">
          <table>
            <thead>
              <tr>
                <th>Buyer and bill</th>
                <th>Source</th>
                <th>Expected</th>
                <th>With delay</th>
                <th className="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {ledger.map((r) => (
                <tr key={r.invoice + r.date}>
                  <td>
                    <Link href={"/receivables?buyer=" + encodeURIComponent(r.code)}>{r.buyer}</Link>
                    <div className="hint">{r.invoice}</div>
                  </td>
                  <td>
                    {r.source}
                    {r.high && <div className="hint">High risk</div>}
                  </td>
                  <td>{date(r.date)}</td>
                  <td>
                    {date(r.delayedOn)}
                    {r.delayedOn > data.until && <div className="hint">Outside window</div>}
                  </td>
                  <td className="num">{money(r.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <details>
        <summary>Daily cash movements</summary>
        <div className="scroll-x">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                {["Expected in", "Delayed in", "Out", "Expected balance", "Delayed balance"].map((h) => (
                  <th key={h} className="num">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {expected.days.map((d, i) => (
                <tr key={d.date}>
                  <td>{date(d.date)}</td>
                  <td className="num">{money(d.incoming)}</td>
                  <td className="num">{money(delayed.days[i]!.incoming)}</td>
                  <td className="num">{money(data.out[i]!)}</td>
                  <td className="num">{money(d.balance)}</td>
                  <td className="num">{money(delayed.days[i]!.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
