"use client";
import { useLabels } from "@/components/LabelsProvider";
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
  const { t, say } = useLabels();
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
    s.first ? date(s.first.date) : t("None");
  const rows = [
    [t("First short day"), first(expected), first(delayed)],
    [t("Lowest balance"), money(expected.worst.balance) + " · " + date(expected.worst.date), money(delayed.worst.balance) + " · " + date(delayed.worst.date)],
    [t("Missing to keep {keep}", { keep: money(data.keepAtLeast) }), money(expected.worst.gap), money(delayed.worst.gap)],
    [t("Expected receipts"), money(expected.total), money(delayed.total)],
    [t("Closing balance"), money(expected.end), money(delayed.end)],
  ];
  return (
    <section className={"card " + css.box} aria-label={t("30-day payment delay scenario")}>
      <div>
        <h2>{t("What if buyers pay late?")}</h2>
        <p className="sub">{t("30 days · {today} – {until} · End-of-day balances", { today: date(data.today), until: date(data.until) })}</p>
      </div>
      <div className={css.numbers}>
        <div>{t("Received in past 30 days")}<strong>{money(data.received30)}</strong>
        </div>
        <div>{t("Opening balance")}<strong>{money(data.startBalance)}</strong>
        </div>
        <div>{t("Payments going out")}<strong>{money(outgoing)}</strong>
        </div>
      </div>
      <div className={css.controls}>
        <label>{t("Delay payments from")}<select value={current} onChange={(e) => setTarget(e.target.value)}>
            <option value="all">{t("All buyers")}</option>
            <option value="high">{t("High-risk bills only")}</option>
            {buyers.map(([code, name]) => (<option key={code} value={"buyer:" + code}>
                {name} · {code}
              </option>))}
          </select>
        </label>
        <label>{t(delay === 1 ? "Delay by {delay} day" : "Delay by {delay} days", { delay })}<input
            aria-label={t("Delay in days")}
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
        >{t("Reset")}</button>
      </div>
      <div className={css.callout} role="status">
        <strong>
          {delayed.first ? t("On {date}, cash falls {gap} below your {keepAtLeast} minimum.", { date: date(delayed.first.date), gap: money(delayed.first.gap), keepAtLeast: money(data.keepAtLeast) }) : t("Cash stays at or above {keepAtLeast} for all 30 days.", { keepAtLeast: money(data.keepAtLeast) })}
        </strong>
        <div>
          {!ledger.length ? t("No dated receipts in this period.") : !shifted.length ? t("No receipts shifted.") : pushedOut > 0 ? t("{pushedOut} moves beyond {until}.", { pushedOut: money(pushedOut), until: date(data.until) }) : t("All delayed receipts still arrive within 30 days.")}
        </div>
      </div>
      <div className={css.summary}>
        <span />
        <strong>{t("As forecast now")}</strong>
        <strong>{t("With delay")}</strong>
        {rows.flatMap(([label, a, b]) => [
          <span key={label}>{label}</span>,
          <span key={label + "a"}>{a}</span>,
          <span key={label + "b"}>{b}</span>,
        ])}
      </div>
      <BalanceChart days={chart} keepAtLeast={data.keepAtLeast} comparisonLabel={t("Delayed by {n} days", { n: delay })} />
      <p className="hint">{t("Only expected receipts move. Past receipts are shown for reference and are not added again. The preview changes no bills or commitments.")}</p>
      <details>
        <summary>{t("Expected receipts ({n})", { n: ledger.length })}</summary>
        <div className="scroll-x">
          <table>
            <thead>
              <tr>
                <th>{t("Buyer and bill")}</th>
                <th>{t("Source")}</th>
                <th>{t("Expected")}</th>
                <th>{t("With delay")}</th>
                <th className="num">{t("Amount")}</th>
              </tr>
            </thead>
            <tbody>
              {ledger.map((r) => (<tr key={r.invoice + r.date}>
                  <td>
                    <Link href={"/receivables?buyer=" + encodeURIComponent(r.code)}>{r.buyer}</Link>
                    <div className="hint">{r.invoice}</div>
                  </td>
                  <td>
                    {say(r.source)}
                    {r.high && <div className="hint">{t("High risk")}</div>}
                  </td>
                  <td>{say(date(r.date))}</td>
                  <td>
                    {say(date(r.delayedOn))}
                    {r.delayedOn > data.until && <div className="hint">{t("Outside window")}</div>}
                  </td>
                  <td className="num">{money(r.amount)}</td>
                </tr>))}
            </tbody>
          </table>
        </div>
      </details>
      <details>
        <summary>{t("Daily cash movements")}</summary>
        <div className="scroll-x">
          <table>
            <thead>
              <tr>
                <th>{t("Date")}</th>
                {["Expected in", "Delayed in", "Out", "Expected balance", "Delayed balance"].map((h) => (<th key={h} className="num">
                    {say(h)}
                  </th>))}
              </tr>
            </thead>
            <tbody>
              {expected.days.map((d, i) => (<tr key={d.date}>
                  <td>{say(date(d.date))}</td>
                  <td className="num">{money(d.incoming)}</td>
                  <td className="num">{money(delayed.days[i]!.incoming)}</td>
                  <td className="num">{money(data.out[i]!)}</td>
                  <td className="num">{money(d.balance)}</td>
                  <td className="num">{money(delayed.days[i]!.balance)}</td>
                </tr>))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
