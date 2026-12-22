"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { orderPreview, parseCreditAmount, type CreditProfile } from "../../../../../packages/core/src/credit";
import css from "./credit.module.css";

type Buyer = CreditProfile & { name: string; code: string };
export type Portfolio = { asOf: string; buyers: Buyer[] };
type Save = (code: string, limit: number | null) => Promise<string>;
const money = (n: number | null) =>
  n === null
    ? "—"
    : (n / 100).toLocaleString("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: n % 100 ? 2 : 0 });
const score = (b: Buyer) => (b.score === null ? "Limited history" : b.score + " / 100");

export default function Credit({ data, initial, save }: { data: Portfolio; initial?: string; save: Save }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [code, setCode] = useState(initial);
  const visible = data.buyers.filter(
    (b) =>
      (b.name + " " + b.code).toLowerCase().includes(query.trim().toLowerCase()) &&
      (filter === "all" ||
        (filter === "warning" && b.warnings.length > 0) ||
        (filter === "history" && b.score === null) ||
        (filter === "limit" && b.limit !== null && b.outstanding > b.limit)),
  );
  const buyer = visible.find((b) => b.code === code) ?? visible[0];
  return (
    <div className={css.grid}>
      <aside className={css.side}>
        <input
          aria-label="Find buyer"
          type="search"
          placeholder="Search buyer or code"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select aria-label="Filter buyers" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="all">All buyers ({data.buyers.length})</option>
          <option value="warning">Early warnings ({data.buyers.filter((b) => b.warnings.length).length})</option>
          <option value="limit">Over limit</option>
          <option value="history">Limited history</option>
        </select>
        <div className={css.list}>
          {visible.map((b) => (
            <button key={b.code} aria-pressed={buyer?.code === b.code} onClick={() => setCode(b.code)}>
              <strong>{b.name}</strong>
              <span>
                {b.code} · {score(b)}
              </span>
              <span>
                {money(b.overdue)} overdue {b.warnings.length > 0 && <b> · Review</b>}
              </span>
            </button>
          ))}
        </div>
      </aside>
      {buyer ? (
        <Details key={buyer.code} b={buyer} save={save} />
      ) : (
        <p>No matching buyers. Try another name or filter.</p>
      )}
    </div>
  );
}

function Details({ b, save }: { b: Buyer; save: Save }) {
  const [order, setOrder] = useState("");
  const [limit, setLimit] = useState(b.ownerLimit === null ? "" : String(b.ownerLimit / 100));
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();
  const parsed = parseCreditAmount(order);
  const preview =
    parsed !== null && parsed > 0 && Number.isSafeInteger(b.outstanding + parsed) ? orderPreview(b, parsed) : null;
  function change(value: number | null) {
    setNote("");
    start(async () => {
      try {
        const error = await save(b.code, value);
        setNote(error || (value === null ? "Using the suggested limit." : "Owner limit saved."));
        if (!error && value === null) setLimit("");
      } catch {
        setNote("Unable to confirm the change. Reload before retrying.");
      }
    });
  }
  return (
    <div className={css.stack}>
      <section className={"card " + css.stack}>
        <div className={css.row}>
          <div>
            <h2>{b.name}</h2>
            <Link href={`/receivables?buyer=${encodeURIComponent(b.code)}`}>{b.code} · View bills →</Link>
          </div>
          <div>
            <span className="hint">Credit health</span>
            <strong className={css.score}>{score(b)}</strong>
          </div>
        </div>
        <div className={css.stats}>
          <div>
            Outstanding<strong>{money(b.outstanding)}</strong>
          </div>
          <div>
            Overdue<strong>{money(b.overdue)}</strong>
          </div>
          <div>
            Under review<strong>{money(b.disputed)}</strong>
          </div>
        </div>
        <span className="hint">Overdue and disputed amounts can overlap. Both are included in outstanding.</span>
        {b.warnings.length > 0 && (
          <div className={css.notice}>
            <strong>Review before the next order</strong>
            {b.warnings.map((w) => (
              <div key={w}>{w}</div>
            ))}
          </div>
        )}
        {b.score === null ? (
          <p>
            Only {b.history.length} qualifying paid bills in 180 days. At least three are needed for a score and
            suggested limit. {b.brokenDates} missed payment dates in 90 days.{" "}
            {b.oldestDays > 0 && <>Oldest undisputed balance is {b.oldestDays} days late.</>}
          </p>
        ) : (
          <div>
            {b.factors.map((f) => (
              <div className={css.factor} key={f.label}>
                <span>{f.label}</span>
                <strong>{f.points ? "−" + f.points : "0"}</strong>
              </div>
            ))}
          </div>
        )}
        <details>
          <summary>How is this calculated?</summary>
          <p>
            Start at 100. Deduct up to 50 points for the share of late payments, one per day on the oldest undisputed
            overdue bill (up to 30), and 10 per distinct missed promise date in 90 days (up to 20).
          </p>
          <p>
            The suggested limit is the median bill at 80 or higher, half at 60–79, and zero below 60. A delay of 30 days
            on an open undisputed bill or two missed dates also sets the suggestion to zero.
          </p>
          <p>
            These prototype rules use your latest six settled bills without disputes in 180 days. They have not been
            validated against future payments.
          </p>
        </details>
      </section>
      <section className={"card " + css.stack}>
        <h2>Check a new order</h2>
        <p>
          {b.available === null
            ? "Review terms with the buyer before offering credit."
            : b.available === 0
              ? "The working limit leaves no room for additional credit."
              : "The working limit allows up to " + money(b.available) + " in additional credit."}
        </p>
        <div className={css.stats}>
          <div>
            Suggested limit<strong>{money(b.suggested)}</strong>
          </div>
          <div>
            {b.ownerLimit === null ? "Working limit" : "Your limit"}
            <strong>{money(b.limit)}</strong>
          </div>
          <div>
            Available credit<strong>{money(b.available)}</strong>
          </div>
        </div>
        {b.percent !== null && (
          <span className="hint">
            Suggestion uses {b.percent}% of the median paid bill of {money(b.median)}.
          </span>
        )}
        <label>
          New order value (₹)
          <input
            inputMode="decimal"
            value={order}
            placeholder="e.g. 5,00,000"
            maxLength={22}
            onChange={(e) => setOrder(e.target.value)}
          />
        </label>
        <div aria-live="polite">
          {preview ? (
            <div className={css.result}>
              <div className={css.row}>
                <span>Exposure without advance</span>
                <strong>{money(preview.gross)}</strong>
              </div>
              {preview.advance === null ? (
                <p>Set a limit below to calculate an advance.</p>
              ) : (
                <>
                  <div className={css.row}>
                    <span>Suggested advance</span>
                    <strong>{money(preview.advance)}</strong>
                  </div>
                  <div className={css.row}>
                    <span>Exposure after advance</span>
                    <strong>{money(preview.exposure)}</strong>
                  </div>
                  {preview.advance === parsed && <p>This order would require full advance under the working limit.</p>}
                  {b.limit !== null && b.outstanding > b.limit && (
                    <p>Existing exposure remains {money(b.outstanding - b.limit)} over the limit.</p>
                  )}
                </>
              )}
            </div>
          ) : order.trim() ? (
            <span role="alert">Enter a positive amount with up to two decimals.</span>
          ) : (
            <span className="hint">Preview only. No order is placed and no message is sent.</span>
          )}
        </div>
        <details>
          <summary>Set your own credit limit</summary>
          <p>Overrides the suggestion for {b.name}. Enter 0 for advance only. This does not block orders.</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const n = parseCreditAmount(limit);
              if (n === null) setNote("Enter a non-negative rupee amount.");
              else change(n);
            }}
          >
            <label>
              Owner limit (₹)
              <input
                inputMode="decimal"
                required
                maxLength={22}
                value={limit}
                onChange={(e) => {
                  setLimit(e.target.value);
                  setNote("");
                }}
              />
            </label>
            <div className={css.row}>
              <button disabled={pending}>Save limit</button>
              {b.ownerLimit !== null && (
                <button className="ghost" type="button" disabled={pending} onClick={() => change(null)}>
                  Remove override
                </button>
              )}
            </div>
          </form>
        </details>
        {note && <span role="status">{note}</span>}
      </section>
      <section className={"card " + css.stack}>
        <h2>Recent settled bills</h2>
        {b.history.length === 0 ? (
          <p>No qualifying payments yet.</p>
        ) : (
          b.history.map((h) => (
            <div className={css.row} key={h.bill}>
              <div>
                <strong>{h.bill}</strong>
                <div className="hint">Paid {h.paid}</div>
              </div>
              <div>
                {money(h.amount)}
                <div className="hint">{h.lateness ? `${h.lateness} days late` : "On time"}</div>
              </div>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
