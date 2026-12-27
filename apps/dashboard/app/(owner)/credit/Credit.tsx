"use client";
import { useLabels } from "@/components/LabelsProvider";
import { rich } from "@/lib/rich";
import { useState, useTransition } from "react";
import Form from "next/form";
import Link from "next/link";
import { useFormStatus } from "react-dom";
import { orderPreview, parseCreditAmount, type CreditProfile } from "../../../../../packages/core/src/credit";
import css from "./credit.module.css";

type Buyer = CreditProfile & { name: string; code: string };
export type Portfolio = { asOf: string; buyers: Buyer[] };
/** An order that was checked, and the answer. */
type Asked = { code: string; values: Record<string, string | undefined>; answer: React.ReactNode };
type Save = (code: string, limit: number | null) => Promise<string>;
const money = (n: number | null) =>
  n === null
    ? "—"
    : (n / 100).toLocaleString("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: n % 100 ? 2 : 0 });
const score = (b: Buyer) => (b.score === null ? "Limited history" : `${b.score} / 100`);

export default function Credit({ data, initial, save, mayCash, asked }: { data: Portfolio; initial?: string; save: Save; mayCash: boolean; asked?: Asked }) {
  const { t, say } = useLabels();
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
          aria-label={t("Find buyer")}
          type="search"
          placeholder={t("Search buyer or code")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select aria-label={t("Filter buyers")} value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="all">{t("All buyers ({n})", { n: data.buyers.length })}</option>
          <option value="warning">{t("Early warnings ({n})", { n: data.buyers.filter((b) => b.warnings.length).length })}</option>
          <option value="limit">{t("Over limit")}</option>
          <option value="history">{t("Limited history")}</option>
        </select>
        <div className={css.list}>
          {visible.map((b) => (<button key={b.code} aria-pressed={buyer?.code === b.code} onClick={() => setCode(b.code)}>
              <strong>{b.name}</strong>
              <span>
                {b.code} · {say(score(b))}
              </span>
              <span>{rich(t("{overdue} overdue {link}"), { overdue: money(b.overdue), link: b.warnings.length > 0 && <b>{" "}{t("· Review")}</b> })}</span>
            </button>))}
        </div>
      </aside>
      {buyer ? (<Details key={buyer.code} b={buyer} save={save} today={data.asOf} mayCash={mayCash} asked={asked?.code === buyer.code ? asked : undefined} />) : (<p>{t("No matching buyers. Try another name or filter.")}</p>)}
    </div>
  );
}

function CheckButton() {
  const { t } = useLabels(), { pending } = useFormStatus();
  return <button type="submit" disabled={pending}>{pending ? t("Working…") : t("Check my cash too")}</button>;
}

function Details({ b, save, today, mayCash, asked }: { b: Buyer; save: Save; today: string; mayCash: boolean; asked?: Asked }) {
  const { t, say } = useLabels();
  const [order, setOrder] = useState(asked?.values.order ?? "");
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
            <Link href={`/receivables?buyer=${encodeURIComponent(b.code)}`}>{t("{b} · View bills →", { b: b.code })}</Link>
          </div>
          <div>
            <span className="hint">{t("Credit health")}</span>
            <strong className={css.score}>{say(score(b))}</strong>
          </div>
        </div>
        <div className={css.stats}>
          <div>{t("Outstanding")}<strong>{money(b.outstanding)}</strong>
          </div>
          <div>{t("Overdue")}<strong>{money(b.overdue)}</strong>
          </div>
          <div>{t("Under review")}<strong>{money(b.disputed)}</strong>
          </div>
        </div>
        <span className="hint">{t("Overdue and disputed amounts can overlap. Both are included in outstanding.")}</span>
        {b.warnings.length > 0 && (<div className={css.notice}>
            <strong>{t("Review before the next order")}</strong>
            {b.warnings.map((w) => (<div key={w}>{say(w)}</div>))}
          </div>)}
        {b.score === null ? (<p>{rich(t("Only {n} qualifying paid bills in 180 days. At least three are needed for a score and suggested limit. {brokenDates} missed payment dates in 90 days. {link}"), { n: b.history.length, brokenDates: b.brokenDates, link: b.oldestDays > 0 && <>{t("Oldest undisputed balance is {oldestDays} days late.", { oldestDays: b.oldestDays })}</> })}</p>) : (<div>
            {b.factors.map((f) => (<div className={css.factor} key={f.label}>
                <span>{say(f.label)}</span>
                <strong>{f.points ? "−" + f.points : "0"}</strong>
              </div>))}
          </div>)}
        <details>
          <summary>{t("How is this calculated?")}</summary>
          <p>{t("Start at 100. Deduct up to 50 points for the share of late payments, one per day on the oldest undisputed overdue bill (up to 30), and 10 per distinct missed promise date in 90 days (up to 20).")}</p>
          <p>{t("The suggested limit is the median bill at 80 or higher, half at 60–79, and zero below 60. A delay of 30 days on an open undisputed bill or two missed dates also sets the suggestion to zero.")}</p>
          <p>{t("These prototype rules use your latest six settled bills without disputes in 180 days. They have not been validated against future payments.")}</p>
        </details>
      </section>
      <section className={"card " + css.stack}>
        <h2>{t("Check a new order")}</h2>
        <p>
          {b.available === null ? t("Review terms with the buyer before offering credit.") : b.available === 0 ? t("The working limit leaves no room for additional credit.") : t("The working limit allows up to {amount} in additional credit.", { amount: money(b.available) })}
        </p>
        <div className={css.stats}>
          <div>{t("Suggested limit")}<strong>{money(b.suggested)}</strong>
          </div>
          <div>
            {b.ownerLimit === null ? t("Working limit") : t("Your limit")}
            <strong>{money(b.limit)}</strong>
          </div>
          <div>{t("Available credit")}<strong>{money(b.available)}</strong>
          </div>
        </div>
        {b.percent !== null && (<span className="hint">{t("Suggestion uses {percent}% of the median paid bill of {median}.", { percent: b.percent, median: money(b.median) })}</span>)}
        <Form action="/credit" scroll={false} className={css.order}>
        <input type="hidden" name="buyer" value={b.code} />
        <label>{t("New order value (₹)")}<input
            name="order"
            inputMode="decimal"
            value={order}
            placeholder={t("e.g. {x}", { x: "5,00,000" })}
            maxLength={22}
            onChange={(e) => setOrder(e.target.value)}
          />
        </label>
        <div aria-live="polite">
          {preview ? (<div className={css.result}>
              <div className={css.row}>
                <span>{t("Exposure without advance")}</span>
                <strong>{money(preview.gross)}</strong>
              </div>
              {preview.advance === null ? (<p>{t("Set a limit below to calculate an advance.")}</p>) : (<>
                  <div className={css.row}>
                    <span>{t("Suggested advance")}</span>
                    <strong>{money(preview.advance)}</strong>
                  </div>
                  <div className={css.row}>
                    <span>{t("Exposure after advance")}</span>
                    <strong>{money(preview.exposure)}</strong>
                  </div>
                  {preview.advance === parsed && <p>{t("This order would require full advance under the working limit.")}</p>}
                  {b.limit !== null && b.outstanding > b.limit && (<p>{t("Existing exposure remains {limit} over the limit.", { limit: money(b.outstanding - b.limit) })}</p>)}
                </>)}
            </div>) : order.trim() ? (<span role="alert">{t("Enter a positive amount with up to two decimals.")}</span>) : (<span className="hint">{t("Preview only. No order is placed and no message is sent.")}</span>)}
        </div>
        {mayCash && preview && <>
          <h3>{t("Can you afford to supply it?")}</h3>
          <div className={css.terms}>
            <label>{t("What the order costs you (₹)")}<input name="cost" inputMode="decimal" required maxLength={22} defaultValue={asked?.values.cost} placeholder={t("e.g. {x}", { x: "60,000" })} /></label>
            <label>{t("You pay for it on")}<input name="costOn" type="date" required min={today} defaultValue={asked?.values.costOn} /></label>
            <label>{t("The buyer pays the rest on")}<input name="restOn" type="date" required min={today} defaultValue={asked?.values.restOn} /></label>
            <label>{t("Advance you have in mind (₹, optional)")}<input name="advance" inputMode="decimal" maxLength={22} defaultValue={asked?.values.advance} /></label>
            <label>{t("The advance comes on (optional)")}<input name="advanceOn" type="date" min={today} defaultValue={asked?.values.advanceOn} /></label>
          </div>
          <CheckButton />
        </>}
        </Form>
        <div aria-live="polite">{asked?.answer}</div>
        <details>
          <summary>{t("Set your own credit limit")}</summary>
          <p>{t("Overrides the suggestion for {name}. Enter 0 for advance only. This does not block orders.", { name: b.name })}</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const n = parseCreditAmount(limit);
              if (n === null) setNote("Enter a non-negative rupee amount.");
              else change(n);
            }}
          >
            <label>{t("Owner limit (₹)")}<input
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
              <button disabled={pending}>{t("Save limit")}</button>
              {b.ownerLimit !== null && (<button className="ghost" type="button" disabled={pending} onClick={() => change(null)}>{t("Remove override")}</button>)}
            </div>
          </form>
        </details>
        {note && <span role="status">{say(note)}</span>}
      </section>
      <section className={"card " + css.stack}>
        <h2>{t("Recent settled bills")}</h2>
        {b.history.length === 0 ? (<p>{t("No qualifying payments yet.")}</p>) : (b.history.map((h) => (<div className={css.row} key={h.bill}>
              <div>
                <strong>{h.bill}</strong>
                <div className="hint">{t("Paid {paid}", { paid: h.paid })}</div>
              </div>
              <div>
                {money(h.amount)}
                <div className="hint">{h.lateness ? t("{lateness} days late", { lateness: h.lateness }) : t("On time")}</div>
              </div>
            </div>)))}
      </section>
    </div>
  );
}
