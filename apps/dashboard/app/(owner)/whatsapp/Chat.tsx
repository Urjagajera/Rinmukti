"use client";
import { useLabels } from "@/components/LabelsProvider";
import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import css from "./chat.module.css";

type Bill = {
  id: number;
  buyer: number;
  name: string;
  code: string;
  bill: string;
  due: string;
  balance: number;
  status: string;
  consent: boolean;
  stopped: boolean;
  phone: boolean;
  lang: string;
  reserved: boolean;
  waiting: number;
};
type Turn = {
  id: number;
  inbound: string;
  intent: string;
  reply: string;
  proposed: string | null;
  at: string;
  link: string | null;
  waiting: boolean;
  answer: string | null;
  answered: string | null;
};
export type Desk = { bills: Bill[]; thread: Turn[]; today: string; until: string };
const stamp = (s: string) =>
  new Date(s).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
const examples = {
  en: [
    "Balance",
    "Send payment link",
    "I will pay tomorrow",
    "Installments",
    "I already paid",
    "Wrong invoice",
    "Call me later",
  ],
  hi: ["बकाया", "पेमेंट लिंक", "कल पैसे दूंगा", "किस्त", "पैसे भेज दिए", "बिल गलत है", "कल फोन करना"],
  gu: ["બાકી", "લિંક", "કાલે પૈસા આપીશ", "હપ્તા", "પૈસા મોકલી દીધા", "બિલ ખોટું છે", "પછી ફોન કરજો"],
};

export default function Chat({
  bill,
  data,
  send,
  optIn,
}: {
  bill: Bill;
  data: Desk;
  send: (body: unknown) => Promise<string>;
  optIn: (code: string) => Promise<string>;
}) {
  const { lang, t, say } = useLabels();
  const [busy, start] = useTransition(),
    [error, setError] = useState(""),
    [text, setText] = useState("");
  const [language, setLanguage] = useState<keyof typeof examples>(
    bill.lang === "gu" || bill.lang === "hi" ? bill.lang : "en",
  );
  const router = useRouter();
  const log = useRef<HTMLDivElement>(null);
  const retry = useRef<{ key: string; event: string } | null>(null);
  const last = data.thread.at(-1);
  const enabled = bill.consent && !bill.stopped && bill.phone;
  const first = bill.due > data.today ? bill.due : data.today;
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [last?.id]);
  function run(fn: () => Promise<string>) {
    setError("");
    start(async () => {
      try {
        const problem = await fn();
        if (problem) setError(problem);
        else {
          setText("");
          retry.current = null;
          router.replace("/whatsapp?invoice=" + bill.id, { scroll: false });
        }
      } catch {
        setError(t("Could not confirm delivery. Retry the same message or reload."));
      }
    });
  }
  function turn(action: string, value?: string, exchange?: number) {
    const body = { invoice: bill.id, buyer: bill.buyer, action, text: value, exchange, language };
    const key = JSON.stringify(body);
    if (retry.current?.key !== key) retry.current = { key, event: crypto.randomUUID() };
    const event = retry.current.event;
    run(() => send({ ...body, event }));
  }
  return (
    <div className={css.grid}>
      <aside className={`card ${css.stack}`}>
        <label>{t("Buyer and bill")}<select disabled={busy} value={bill.id} onChange={(e) => router.push("/whatsapp?invoice=" + e.target.value)}>
            {data.bills.map((b) => (<option key={b.id} value={b.id}>
                {b.waiting ? "• " : ""}
                {b.name} · {b.bill}
              </option>))}
          </select>
        </label>
        <div>
          <strong>{bill.name}</strong>
          <p className="sub">{t("{bill} · Due {due}", { bill: bill.bill, due: bill.due })}</p>
          <h2>{(bill.balance / 100).toLocaleString("en-IN", { style: "currency", currency: "INR" })}</h2>
        </div>
        <label>{t("Agent language")}<select
            disabled={busy}
            value={language}
            onChange={(e) => setLanguage(e.target.value as keyof typeof examples)}
          >
            <option value="en">{t("English")}</option>
            <option value="hi">हिन्दी</option>
            <option value="gu">ગુજરાતી</option>
          </select>
        </label>
        {bill.stopped ? (<p role="status">{t("Reminders stopped for this buyer.")}</p>) : !bill.phone ? (<p>{t("Add a phone number in Buyers.")}</p>) : !bill.consent ? (<form
            className={css.stack}
            onSubmit={(e) => {
              e.preventDefault();
              run(() => optIn(bill.code));
            }}
          >
            <label>
              <input type="checkbox" required />{" "}{t("This buyer agreed to WhatsApp reminders.")}</label>
            <button disabled={busy}>{t("Record opt-in")}</button>
          </form>) : (<strong>{t("WhatsApp consent recorded")}</strong>)}
        <Link href="/buyers">{t("Manage buyer preferences")}</Link>
        <div>
          <h3>{t("Needs a reply")}</h3>
          {data.bills.some((b) => b.waiting) ? (data.bills
              .filter((b) => b.waiting)
              .map((b) => (<Link key={b.id} style={{ display: "block" }} href={"/whatsapp?invoice=" + b.id}>
                  {b.name} · {b.bill} ({b.waiting})
                </Link>))) : (<p className="sub">{t("No open handoffs")}</p>)}
        </div>
      </aside>
      <section className={`card ${css.stack}`}>
        <strong>{t("Conversation · {bill}", { bill: bill.bill })}</strong>
        <div className={css.log} role="log" ref={log} aria-label={t("Simulated messages")}>
          {!last && (<div className={css.empty}>{t("Simulate a buyer asking for a payment link or proposing a date. The agent will reply here.")}</div>)}
          {data.thread.map((item) => (<div key={item.id}>
              <div className={css.incoming}>
                <small>{t("Buyer · {at} IST", { at: stamp(item.at) })}</small>
                {item.inbound}
              </div>
              <div className={css.outgoing}>
                <small>{t("Agent · {x}", { x: say(item.intent.replaceAll("_", " ")) })}</small>
                {item.reply}
                {item.link && (<a href={item.link} target="_blank" rel="noreferrer">{t("Open buyer payment page ↗")}</a>)}
                {item.proposed && item.id === last?.id && enabled && (<button disabled={busy} onClick={() => turn("confirm", undefined, item.id)}>{t("Confirm {proposed} as buyer", { proposed: item.proposed })}</button>)}
              </div>
              {item.answer && (<div className={css.outgoing}>
                  <small>{t("Owner · {answered} IST", { answered: stamp(item.answered!) })}</small>
                  {item.answer}
                </div>)}
              {item.waiting && enabled && (<form
                  className={css.row}
                  onSubmit={(e) => {
                    e.preventDefault();
                    turn("answer", String(new FormData(e.currentTarget).get("answer")), item.id);
                  }}
                >
                  <input
                    name="answer"
                    aria-label={t("Owner reply")}
                    placeholder={t("Reply as owner")}
                    maxLength={1000}
                    required
                  />
                  <button disabled={busy}>{t("Reply")}</button>
                </form>)}
            </div>))}
        </div>
        {error && (<p role="alert" className="banner critical">
            {say(error)}
          </p>)}
        {enabled && (<>
            <div className={css.row}>
              {examples[language].map((s) => (<button type="button" className="ghost" key={s} disabled={busy} onClick={() => setText(s)}>
                  {s}
                </button>))}
            </div>
            <form
              className={css.row}
              onSubmit={(e) => {
                e.preventDefault();
                turn("message", text.trim());
              }}
            >
              <input
                aria-label={t("Buyer message")}
                value={text}
                maxLength={1000}
                required
                disabled={busy}
                onChange={(e) => setText(e.target.value)}
                placeholder={t("Type a buyer message")}
              />
              <button disabled={busy || !text.trim()}>{t("Send as buyer")}</button>
            </form>
            {first <= data.until && !bill.reserved && ["open", "part_paid"].includes(bill.status) && (<form
                className={css.row}
                onSubmit={(e) => {
                  e.preventDefault();
                  turn("message", "Pay on " + new FormData(e.currentTarget).get("date"));
                }}
              >
                <input
                  name="date"
                  type="date"
                  aria-label={t("Proposed payment date")}
                  min={first}
                  max={data.until}
                  required
                />
                <button className="ghost" disabled={busy}>{t("Propose date")}</button>
              </form>)}
          </>)}
        {!bill.stopped && (<button
            className="ghost"
            disabled={busy}
            onClick={() => {
              if (window.confirm(t("Save STOP and turn off all reminders for this buyer?"))) turn("message", "STOP");
            }}
          >{t("Simulate STOP")}</button>)}
      </section>
    </div>
  );
}
