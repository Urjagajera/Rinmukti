"use client";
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
        setError("Could not confirm delivery. Retry the same message or reload.");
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
        <label>
          Buyer and bill
          <select disabled={busy} value={bill.id} onChange={(e) => router.push("/whatsapp?invoice=" + e.target.value)}>
            {data.bills.map((b) => (
              <option key={b.id} value={b.id}>
                {b.waiting ? "• " : ""}
                {b.name} · {b.bill}
              </option>
            ))}
          </select>
        </label>
        <div>
          <strong>{bill.name}</strong>
          <p className="sub">
            {bill.bill} · Due {bill.due}
          </p>
          <h2>{(bill.balance / 100).toLocaleString("en-IN", { style: "currency", currency: "INR" })}</h2>
        </div>
        <label>
          Agent language
          <select
            disabled={busy}
            value={language}
            onChange={(e) => setLanguage(e.target.value as keyof typeof examples)}
          >
            <option value="en">English</option>
            <option value="hi">हिन्दी</option>
            <option value="gu">ગુજરાતી</option>
          </select>
        </label>
        {bill.stopped ? (
          <p role="status">Reminders stopped for this buyer.</p>
        ) : !bill.phone ? (
          <p>Add a phone number in Buyers.</p>
        ) : !bill.consent ? (
          <form
            className={css.stack}
            onSubmit={(e) => {
              e.preventDefault();
              run(() => optIn(bill.code));
            }}
          >
            <label>
              <input type="checkbox" required /> This buyer agreed to WhatsApp reminders.
            </label>
            <button disabled={busy}>Record opt-in</button>
          </form>
        ) : (
          <strong>WhatsApp consent recorded</strong>
        )}
        <Link href="/buyers">Manage buyer preferences</Link>
        <div>
          <h3>Needs a reply</h3>
          {data.bills.some((b) => b.waiting) ? (
            data.bills
              .filter((b) => b.waiting)
              .map((b) => (
                <Link key={b.id} style={{ display: "block" }} href={"/whatsapp?invoice=" + b.id}>
                  {b.name} · {b.bill} ({b.waiting})
                </Link>
              ))
          ) : (
            <p className="sub">No open handoffs</p>
          )}
        </div>
      </aside>
      <section className={`card ${css.stack}`}>
        <strong>Conversation · {bill.bill}</strong>
        <div className={css.log} role="log" ref={log} aria-label="Simulated messages">
          {!last && (
            <div className={css.empty}>
              Simulate a buyer asking for a payment link or proposing a date. The agent will reply here.
            </div>
          )}
          {data.thread.map((t) => (
            <div key={t.id}>
              <div className={css.incoming}>
                <small>Buyer · {stamp(t.at)} IST</small>
                {t.inbound}
              </div>
              <div className={css.outgoing}>
                <small>Agent · {t.intent.replaceAll("_", " ")}</small>
                {t.reply}
                {t.link && (
                  <a href={t.link} target="_blank" rel="noreferrer">
                    Open buyer payment page ↗
                  </a>
                )}
                {t.proposed && t.id === last?.id && enabled && (
                  <button disabled={busy} onClick={() => turn("confirm", undefined, t.id)}>
                    Confirm {t.proposed} as buyer
                  </button>
                )}
              </div>
              {t.answer && (
                <div className={css.outgoing}>
                  <small>Owner · {stamp(t.answered!)} IST</small>
                  {t.answer}
                </div>
              )}
              {t.waiting && enabled && (
                <form
                  className={css.row}
                  onSubmit={(e) => {
                    e.preventDefault();
                    turn("answer", String(new FormData(e.currentTarget).get("answer")), t.id);
                  }}
                >
                  <input
                    name="answer"
                    aria-label="Owner reply"
                    placeholder="Reply as owner"
                    maxLength={1000}
                    required
                  />
                  <button disabled={busy}>Reply</button>
                </form>
              )}
            </div>
          ))}
        </div>
        {error && (
          <p role="alert" className="banner critical">
            {error}
          </p>
        )}
        {enabled && (
          <>
            <div className={css.row}>
              {examples[language].map((s) => (
                <button type="button" className="ghost" key={s} disabled={busy} onClick={() => setText(s)}>
                  {s}
                </button>
              ))}
            </div>
            <form
              className={css.row}
              onSubmit={(e) => {
                e.preventDefault();
                turn("message", text.trim());
              }}
            >
              <input
                aria-label="Buyer message"
                value={text}
                maxLength={1000}
                required
                disabled={busy}
                onChange={(e) => setText(e.target.value)}
                placeholder="Type a buyer message"
              />
              <button disabled={busy || !text.trim()}>Send as buyer</button>
            </form>
            {first <= data.until && !bill.reserved && ["open", "part_paid"].includes(bill.status) && (
              <form
                className={css.row}
                onSubmit={(e) => {
                  e.preventDefault();
                  turn("message", "Pay on " + new FormData(e.currentTarget).get("date"));
                }}
              >
                <input
                  name="date"
                  type="date"
                  aria-label="Proposed payment date"
                  min={first}
                  max={data.until}
                  required
                />
                <button className="ghost" disabled={busy}>
                  Propose date
                </button>
              </form>
            )}
          </>
        )}
        {!bill.stopped && (
          <button
            className="ghost"
            disabled={busy}
            onClick={() => {
              if (window.confirm("Save STOP and turn off all reminders for this buyer?")) turn("message", "STOP");
            }}
          >
            Simulate STOP
          </button>
        )}
      </section>
    </div>
  );
}
