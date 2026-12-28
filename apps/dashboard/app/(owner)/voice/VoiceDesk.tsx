"use client";
import { Find } from "@/components/Find";
import { PickOne } from "@/components/Picker";
import { useLabels } from "@/components/LabelsProvider";
import { useEffect, useRef, useState, useTransition } from "react";
import { labels, predict, type Lang, type Outcome } from "@/lib/voice";
import styles from "./voice.module.css";
import { callState, describeDelivery } from "../../../../../packages/core/src/delivery";

type Bill = { id: number; bill: string; name: string; due: string; lang: string };
type Call = {
  id: number;
  bill: string;
  name: string;
  lang: Lang;
  scheduled: string;
  attempted: string | null;
  state: string;
  reason: string | null;
  delivery: "simulated" | "twilio";
  speech: boolean;
  outcome: Outcome | "acknowledged" | null;
  callback: string | null;
};
export type Desk = { speechEnabled: boolean; twilio: boolean; bills: Bill[]; history: Call[] };
/** A live call with a result from Twilio. */
const ended = (c: Call) => callState(c.state, c.reason) !== c.state;
const stamp = (value: string) =>
  new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
const languages = (
  <>
    <option value="en">English</option>
    <option value="hi">हिन्दी</option>
    <option value="gu">ગુજરાતી</option>
  </>
);
const copy = {
  en: {
    intro: "Hello, I’m Priya, Rinmukti’s AI assistant. Is this a good time for a payment reminder?",
    question: "When do you expect to make your payment?",
    callback: "When should we call back?",
    stop: "Understood. We’ll stop voice calls.",
    promise: "Thank you. Please confirm the date with the owner.",
    paid_claim: "Thank you. The owner will check the receipt.",
    dispute: "I’ll flag the bill for review.",
    human: "I’ll ask the owner to follow up.",
  },
  hi: {
    intro: "नमस्ते, मैं रिनमुक्ति की एआई सहायक प्रिया हूँ। क्या अभी भुगतान के बारे में बात कर सकते हैं?",
    question: "आप कब तक भुगतान कर पाएंगे?",
    callback: "हम दोबारा कब फ़ोन करें?",
    stop: "ठीक है, हम कॉल बंद कर देंगे।",
    promise: "धन्यवाद। कृपया मालिक से तारीख की पुष्टि करें।",
    paid_claim: "धन्यवाद। मालिक भुगतान की जाँच करेंगे।",
    dispute: "बिल की जाँच का अनुरोध दर्ज करूँगी।",
    human: "मैं मालिक से बात करने को कहूँगी।",
  },
  gu: {
    intro: "નમસ્તે, હું ઋણમુક્તિની એઆઈ સહાયક પ્રિયા છું. શું અત્યારે ચુકવણી વિશે વાત કરી શકીએ?",
    question: "તમે ક્યારે ચુકવણી કરી શકશો?",
    callback: "ફરી ક્યારે ફોન કરીએ?",
    stop: "સારું, અમે ફોન બંધ કરીશું.",
    promise: "આભાર. કૃપા કરીને માલિક સાથે તારીખની પુષ્ટિ કરો.",
    paid_claim: "આભાર. માલિક ચુકવણી તપાસશે.",
    dispute: "હું બિલ તપાસવા માટે જણાવીશ.",
    human: "હું માલિકને વાત કરવા જણાવીશ.",
  },
};
type SpeechInput = {
  lang: string;
  start(): void;
  abort(): void;
  onresult: (event: { results: { transcript: string }[][] }) => void;
  onerror: () => void;
  onend: () => void;
};
type SpeechWindow = Window & {
  SpeechRecognition?: new () => SpeechInput;
  webkitSpeechRecognition?: new () => SpeechInput;
};

export default function VoiceDesk({ data, update }: { data: Desk; update: (body: unknown) => Promise<string> }) {
  const { lang, t, say } = useLabels();
  const [busy, start] = useTransition();
  const [message, setMessage] = useState("");
  const [speech, setSpeech] = useState(false);
  const [live, setLive] = useState(false);
  const [billId, setBillId] = useState("");
  const [offset, setOffset] = useState("3");
  const [voiceLang, setLang] = useState<Lang>("en");
  const [selected, setSelected] = useState<Call | null>(null);
  const [reply, setReply] = useState("");
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [audio, setAudio] = useState("");
  const [listening, setListening] = useState(false);
  const mic = useRef<SpeechInput | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const lines = copy[voiceLang];
  useEffect(
    () => () => {
      mic.current?.abort();
      window.speechSynthesis?.cancel();
    },
    [],
  );
  function reset(call: Call | null, next: Lang) {
    mic.current?.abort();
    mic.current = null;
    window.speechSynthesis?.cancel();
    setSelected(call);
    setLang(next);
    setReply("");
    setOutcome(null);
    setConfirmed(false);
    setAudio("");
    setListening(false);
  }
  function submit(body: unknown, ok: string) {
    setMessage("");
    start(async () => {
      try {
        const error = await update(body);
        setMessage(error || ok);
        if (!error) {
          reset(null, voiceLang);
          setBillId("");
          setLive(false);
          setSpeech(false);
        }
      } catch {
        setMessage(t("Could not confirm the change. Refresh before trying again."));
      }
    });
  }
  function speak(text: string) {
    const engine = window.speechSynthesis;
    if (!engine) {
      setAudio(t("Speech unavailable. Read the prompt below."));
      return;
    }
    engine.cancel();
    const line = new SpeechSynthesisUtterance(text);
    line.lang = voiceLang + "-IN";
    const voice = engine.getVoices().find((v) => v.lang.toLowerCase().startsWith(voiceLang));
    if (voice) line.voice = voice;
    else if (voiceLang !== "en") {
      setAudio(t("No matching voice installed. Use the written prompt."));
      return;
    }
    line.onerror = (e) => {
      if (!["interrupted", "canceled"].includes(e.error)) setAudio(t("Playback failed. Use the written prompt."));
    };
    setAudio("");
    engine.speak(line);
  }
  function listen() {
    const w = window as SpeechWindow;
    const Recognition = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Recognition) {
      setAudio(t("Speech recognition unavailable. Type a reply instead."));
      return;
    }
    window.speechSynthesis?.cancel();
    const input = new Recognition();
    mic.current = input;
    input.lang = voiceLang + "-IN";
    input.onresult = (e) => {
      if (mic.current === input) {
        setReply(e.results[0]?.[0]?.transcript ?? "");
        setOutcome(null);
      }
    };
    input.onerror = () => {
      if (mic.current === input) setAudio(t("Couldn’t hear a reply. Try typing instead."));
    };
    input.onend = () => {
      if (mic.current === input) setListening(false);
    };
    setAudio("");
    setListening(true);
    try {
      input.start();
    } catch {
      setListening(false);
      setAudio(t("Could not start microphone. Type instead."));
    }
  }
  const sample = {
    en: "Your sample bill for 2,000 rupees is due in three days. ",
    hi: "आपका दो हज़ार रुपये का नमूना बिल तीन दिन में देय है। ",
    gu: "તમારા બે હજાર રૂપિયાના નમૂના બિલની ચુકવણી ત્રણ દિવસમાં કરવાની છે. ",
  };
  const question = (selected ? "" : sample[voiceLang]) + lines.question;
  const prompt = confirmed ? question : lines.intro;
  const suggest = (value: Outcome) => {
    setOutcome(value);
    if (value !== "no_answer" && value !== "cancel") speak(lines[value]);
  };
  return (
    <>
      <div className="topbar">
        <div>
          <h1>{t("Voice agent")}</h1>
          <p className="sub">{t(data.twilio ? "Twilio enabled · All times IST" : "Browser simulation · All times IST")}</p>
        </div>
        <button disabled={busy} onClick={() => submit({ action: "run" }, "Checked due voice reminders.")}>
          {data.twilio ? t("Run due calls, including live") : t("Check due calls")}
        </button>
      </div>
      <p className={styles.note}>
        {data.twilio ? t("Live reminders call approved numbers and use Twilio credit. Practice calls and simulations stay local.") : t("No phone numbers are dialled. The scheduler records simulated attempts. Review a reply to log its outcome.")}
      </p>
      {message && (<div className="banner" role="status">
          {say(message)}
        </div>)}
      <div className={styles.grid}>
        <form
          className={"card " + styles.stack}
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            submit(
              {
                action: "schedule",
                delivery: live ? "twilio" : "simulated",
                speech: live && speech,
                invoice: Number(f.get("invoice")),
                language: f.get("lang"),
                days: offset ? Number(offset) : null,
                date: f.get("date") || undefined,
                time: f.get("time"),
                consent: f.has("consent"),
              },
              live ? "Live Twilio reminder scheduled." : "Simulated reminder scheduled.",
            );
          }}
        >
          <h2>{t("Schedule a reminder")}</h2>
          {data.bills.length ? (<>
              <PickOne name="invoice" legend={t("Open bill")} label={t("Search buyer or bill")} value={billId} onChange={(id) => { setBillId(id); setLive(false); setSpeech(false); }}
                items={data.bills.map((b) => ({ id: String(b.id), name: b.name, lines: [`${b.bill} · ${t("Due {date}", { date: b.due })}`] }))}/>
              <label>{t("When")}<select value={offset} onChange={(e) => setOffset(e.target.value)}>
                  <option value="3">{t("3 days before due date")}</option>
                  <option value="2">{t("2 days before due date")}</option>
                  <option value="">{t("Custom date")}</option>
                </select>
              </label>
              {!offset && (<label>{t("Call date")}<input name="date" type="date" required />
                </label>)}
              <div className={styles.row}>
                <label>{t("Time")}<input type="time" name="time" defaultValue="11:00" required />
                </label>
                <label>{t("Language")}<select name="lang">{languages}</select>
                </label>
              </div>
              {data.twilio && (<label style={{ display: "block" }}>
                  <input type="checkbox" checked={live} onChange={e => { setLive(e.target.checked); setSpeech(false); }} />{" "}{t("Place a real call with Twilio")}</label>)}
              {live && data.speechEnabled && (<label style={{ display: "block" }}>
                  <input type="checkbox" checked={speech} onChange={e => setSpeech(e.target.checked)} />{" "}{t("Offer spoken replies")}</label>)}
              {live && speech && <p className={styles.note}>{t("The buyer can press 3 to allow Twilio transcription. Two speech turns cost extra. Confirmed replies go to Calls for review.")}</p>}
              {live && <p className={styles.note}>{t("The buyer can press 1 to acknowledge, 2 for a human follow-up or 9 to stop calls. No amount or name is read aloud.")} {t("Real calls count towards your monthly limit.")}</p>}
              <label style={{ display: "block" }}>
                <input type="checkbox" key={billId + live + speech} name="consent" required />{" "}{t("This buyer agreed to voice reminders.")}</label>
              <button disabled={busy}>{live ? t("Schedule live Twilio call") : t("Schedule simulated call")}</button>
            </>) : (<p>{t("No eligible bills. Check buyer contact details and existing reminders.")}</p>)}
          <p className={styles.note}>{t("The next scheduler run checks working hours, contact limits and payment status. Ineligible calls are skipped or deferred.")}</p>
        </form>
        <div ref={panel} className={"card " + styles.stack}>
          <div className={styles.row}>
            <h2>{selected ? t("Review reply") : t("Practice call")}</h2>
            {selected && (<button className="ghost" onClick={() => reset(null, voiceLang)}>{t("Exit review")}</button>)}
          </div>
          {selected ? (<strong>
              {selected.name} · {selected.bill}
            </strong>) : (<label>{t("Practice language")}<select value={voiceLang} onChange={(e) => reset(null, e.target.value as Lang)}>
                {languages}
              </select>
            </label>)}
          <p className={styles.bubble} lang={voiceLang}>
            {prompt}
          </p>
          <div className={styles.row}>
            <button disabled={listening} onClick={() => speak(prompt)}>{t("Play prompt")}</button>
            {!confirmed && (<button
                className="ghost"
                onClick={() => {
                  setConfirmed(true);
                  speak(question);
                }}
              >{t("Simulate verified buyer")}</button>)}
          </div>
          {confirmed && (<>
              <label>{t("Buyer reply")}<input
                  value={reply}
                  maxLength={300}
                  onChange={(e) => {
                    setReply(e.target.value);
                    setOutcome(null);
                  }}
                  placeholder={t("Try “Call me tomorrow”")}
                />
              </label>
              <div className={styles.row}>
                <button className="ghost" onClick={() => (listening ? mic.current?.abort() : listen())}>
                  {listening ? t("Stop listening") : t("Use microphone")}
                </button>
                <button disabled={!reply.trim() || listening} onClick={() => suggest(predict(reply))}>{t("Hear response")}</button>
              </div>
              <p className={styles.note}>{t("Use fictional replies. Your browser may process speech online. Rinmukti saves no audio or transcript.")}</p>
            </>)}
          {audio && <p role="status">{audio}</p>}
          {(confirmed || selected) && (<label>{t("Review outcome")}<select value={outcome ?? ""} onChange={(e) => suggest(e.target.value as Outcome)}>
                <option disabled value="">{t("Select an outcome")}</option>
                {Object.entries(labels)
                  .filter(([k]) => k !== "cancel" && (confirmed || ["stop", "no_answer", "human"].includes(k)))
                  .map(([k, v]) => (<option value={k} key={k}>
                      {say(v)}
                    </option>))}
              </select>
            </label>)}
          {outcome && outcome !== "no_answer" && outcome !== "cancel" && (<p className={styles.bubble} aria-live="polite" lang={voiceLang}>
              {lines[outcome]}
            </p>)}
          {selected && outcome ? (<form
              className={styles.stack}
              onSubmit={(e) => {
                e.preventDefault();
                submit(
                  {
                    action: "finish",
                    id: selected.id,
                    outcome,
                    callback: new FormData(e.currentTarget).get("callback") || undefined,
                  },
                  "Outcome recorded.",
                );
              }}
            >
              {outcome === "callback" && (<label>{t("Confirm callback time (IST)")}<input type="datetime-local" name="callback" required />
                </label>)}
              <p className={styles.note}>
                {outcome === "stop" ? t("Saving blocks future voice calls for this buyer.") : t("Only callbacks are rescheduled. Review payments, promises and disputes separately.")}
              </p>
              <button disabled={busy}>{t("Save outcome")}</button>
            </form>) : (!selected && (<div className={styles.row}>
                <button className="ghost" onClick={() => reset(null, voiceLang)}>{t("Reset practice")}</button>
                <span className={styles.note}>{t("Practice is never saved.")}</span>
              </div>))}
        </div>
      </div>
      <section className="card">
        <h2>{t("Queue and call history")}</h2>
        {!data.history.length && (<p className={styles.note}>{t("Scheduled reminders and callback requests will appear here.")}</p>)}
        {data.history.length > 0 && <Find label="Bill or buyer">{data.history.map((c) => (<div key={c.id} className={styles.entry} data-find={`${c.name} ${c.bill}`}>
            <div>
              <strong>
                {c.name} · {c.bill}
              </strong>
              <div>
                {say(stamp(c.attempted ?? c.scheduled))} · {c.lang.toUpperCase()} · {c.delivery === "twilio" && `${c.speech ? t("Twilio voice") : t("Twilio keypad")} · `}{say(describeDelivery({ kind: "call", state: callState(c.state, c.reason) }).label)}
              </div>
              <div className={styles.note}>
                {c.outcome === "acknowledged" ? t("Reminder acknowledged") : c.outcome ? say(labels[c.outcome]) : ended(c) ? say(describeDelivery({ kind: "call", state: callState(c.state, c.reason) }).next ?? "") : c.reason && say(c.reason)}
                {c.outcome && c.delivery === "twilio" && c.reason && !ended(c) && " · " + say(c.reason)}
                {c.callback && " · " + say(stamp(c.callback))}
              </div>
            </div>
            {c.state === "scheduled" && (<button
                disabled={busy}
                className="ghost"
                onClick={() => submit({ action: "finish", outcome: "cancel", id: c.id }, "Schedule cancelled.")}
              >{t("Cancel")}</button>)}
            {c.state === "simulated" && (<button
                onClick={() => {
                  reset(c, c.lang);
                  panel.current?.scrollIntoView({ block: "center" });
                }}
              >{t("Review reply")}</button>)}
          </div>))}</Find>}
      </section>
    </>
  );
}
