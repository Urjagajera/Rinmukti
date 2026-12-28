"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Icon } from "@/components/Icon";
import { useLabels } from "@/components/LabelsProvider";
import picker from "@/components/picker.module.css";
import { ist } from "@/lib/format";
import { LOCALE } from "@/lib/i18n";
import { questions } from "../../../../../packages/core/src/ask";
import type { AskChat, AskMessage } from "../../../../../packages/db/src/askChats";
import styles from "./ask.module.css";

/** Sarvam takes 30 seconds at most. */
const LONGEST = 25_000;

interface Props {
  chats: AskChat[]; voice: boolean; chatId?: number; messages: AskMessage[];
  ask: (question: string, chatId?: number, retry?: { messageId: number; suggestId: string }) => Promise<{ chatId: number } | { error: string }>;
  remove: (chatId: number) => Promise<void>;
}

export default function Assistant({ chats, voice, chatId, messages, ask, remove }: Props) {
  const { t, say, lang } = useLabels();
  const router = useRouter();
  const [value, setValue] = useState("");
  const [asking, setAsking] = useState("");
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [mic, setMic] = useState<"off" | "starting" | "on" | "reading">("off");
  const [pending, start] = useTransition();
  const last = useRef<HTMLLIElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const gone = useRef(false);

  const shown = useRef(chatId ? 0 : messages.length);
  useEffect(() => {
    if (messages.length > shown.current && messages.length > 1) last.current?.scrollIntoView({ block: "start" });
    shown.current = messages.length;
  }, [messages.length]);
  useEffect(() => {
    gone.current = false;
    return () => { gone.current = true; if (recorder.current?.state === "recording") recorder.current.stop(); };
  }, []);

  function submit(input: string, retry?: { messageId: number; suggestId: string }) {
    const question = input.trim();
    if (!question || pending) return;
    setError("");
    setAsking(question);
    start(async () => {
      const r = await ask(question, chatId, retry).catch(() => ({ error: t("I couldn’t load your records. Please try again.") }));
      if ("error" in r) { setError(r.error); setValue(question); return; }
      setValue("");
      if (r.chatId !== chatId) router.replace(`/ask?chat=${r.chatId}`, { scroll: false });
    });
  }

  async function listen() {
    setError("");
    setMic("starting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream, { audioBitsPerSecond: 32_000 });
      const parts: Blob[] = [];
      const timer = setTimeout(() => rec.state === "recording" && rec.stop(), LONGEST);
      rec.ondataavailable = (e) => parts.push(e.data);
      rec.onstop = async () => {
        clearTimeout(timer);
        stream.getTracks().forEach((track) => track.stop());
        if (gone.current) return;
        setMic("reading");
        const r = await fetch("/ask/voice", { method: "POST", body: new Blob(parts, { type: rec.mimeType }) }).catch(() => null);
        const data = (await r?.json().catch(() => null)) as { text?: string; message?: string } | null;
        if (gone.current) return;
        setMic("off");
        if (r?.ok && data?.text) { setValue(data.text); submit(data.text); }
        else setError(say(data?.message ?? "No question was heard. Try again, or type it."));
      };
      recorder.current = rec;
      if (gone.current) { clearTimeout(timer); stream.getTracks().forEach((track) => track.stop()); return; }
      rec.start();
      setMic("on");
    } catch {
      setMic("off");
      setError(t("Could not start microphone. Type instead."));
    }
  }

  const busy = pending || mic !== "off";
  const current = chats.find((c) => c.id === chatId);
  const prompts = (
    <div className={styles.prompts}>
      {Object.values(questions).map((q) => <button className="ghost" type="button" key={q} disabled={busy} onClick={() => submit(q)}>{say(q)}</button>)}
    </div>
  );
  return (
    <>
      <div className="topbar">
        <div>
          <h1>{t("Ask Rinmukti")}</h1>
          <p className="sub">{t("Check your business records. Asking a question never contacts a buyer or changes your books.")}</p>
        </div>
        {chatId && <Link className="button" href="/ask">{t("New chat")}</Link>}
      </div>
      <div className={`${picker.grid} ${styles.grid}`}>
        <nav className={picker.side} aria-label={t("Your chats")}>
          <h2>{t("Your chats")}</h2>
          {chats.length ? (
            <div className={picker.list}>
              {chats.map((c) => (
                <Link key={c.id} href={`/ask?chat=${c.id}`} aria-current={c.id === chatId ? "true" : undefined}>
                  {say(c.title)}<span>{ist(c.updatedAt, true, LOCALE[lang])}</span>
                </Link>
              ))}
            </div>
          ) : <p className="sub">{t("Your questions and answers are kept here. Only you can see them.")}</p>}
        </nav>
        <div className={`${picker.main} ${styles.wrap}`}>
          {current && (
            <div className={styles.chat}>
              <h2>{say(current.title)}</h2>
              {deleting ? (
                <div role="group" aria-label={t("Delete this chat")}>
                  <button type="button" className="ghost danger" disabled={pending} onClick={() => start(() => remove(current.id))}>{t("Delete for good")}</button>
                  <button type="button" className="ghost" onClick={() => setDeleting(false)}>{t("Keep it")}</button>
                </div>
              ) : <button type="button" className="ghost" onClick={() => setDeleting(true)}>{t("Delete this chat")}</button>}
            </div>
          )}
          <ol className={styles.messages} aria-live="polite" aria-busy={pending}>
            {messages.map(({ id, question, answer: data }, i) => (
              <li key={id} ref={i === messages.length - 1 ? last : undefined}>
                <p className={styles.question}>{say(question)}</p>
                <section className={`card ${styles.answer}`}>
                  <h3>{say(data.headline)}</h3>
                  <p className="sub">{say(data.detail)}</p>
                  {data.records.length > 0 && (
                    <ul>
                      {data.records.map((row, n) => (
                        <li key={n}><Link href={row.href}><strong>{say(row.label)}</strong><span>{say(row.detail)}</span></Link></li>
                      ))}
                    </ul>
                  )}
                  {data.aiOptions && (
                    <div>
                      <p className="hint">{t("AI matching shares the question above with {then} if needed. Leave out names and private details. Your business records stay here.", { then: data.aiOptions.join(" → ") })}</p>
                      <button className="ghost" type="button" disabled={busy} onClick={() => submit(question, { messageId: id, suggestId: crypto.randomUUID() })}>{t("Suggest a question with AI")}</button>
                    </div>
                  )}
                  {data.suggestion && (
                    <div>
                      <p className="hint">{t("Suggested by {provider}", { provider: data.suggestion.provider })}</p>
                      <button type="button" disabled={busy} onClick={() => submit(questions[data.suggestion!.topic])}>{say(questions[data.suggestion.topic])}</button>
                    </div>
                  )}
                  <div className={styles.meta}>
                    {data.source && <Link href={data.source.href}>{say(data.source.label)} →</Link>}
                    <span>{data.understood && <>{t("Read as: {question}", { question: say(questions[data.understood]) })} · </>}{t("As of {asOf} IST", { asOf: data.asOf })}</span>
                  </div>
                </section>
              </li>
            ))}
            {pending && !deleting && <li><p className={styles.question}>{say(asking)}</p><p>{t("Checking your records…")}</p></li>}
          </ol>
          <form className={styles.form} onSubmit={(e) => { e.preventDefault(); submit(value); }}>
            <label htmlFor="question">{t("Your question")}</label>
            <div>
              <input id="question" value={value} onChange={(e) => setValue(e.target.value)} maxLength={240} required placeholder={t("How much is overdue?")} autoComplete="off" disabled={busy} />
              {voice && (
                <button type="button" className={mic === "on" ? styles.recording : "ghost"} disabled={pending || mic === "starting" || mic === "reading"}
                  onClick={() => (mic === "on" ? recorder.current?.stop() : listen())}>
                  <Icon name="mic" />{mic === "on" ? t("Stop and ask") : t("Speak")}
                </button>
              )}
              <button disabled={busy || !value.trim()}>{t("Ask")}</button>
            </div>
            <span className="hint" role="status">
              {mic === "on" ? t("Listening. Say your question, then press Stop and ask.") : mic === "reading" ? t("Turning your words into text…")
                : t("For one buyer, type “Buyer” followed by their code, for example “Buyer B001”.")}
            </span>
            {voice && <span className="hint">{t("Sarvam turns your voice into text and other languages into English. It gets the question only, never your records.")}</span>}
            {error && <p role="alert" className="banner critical">{error}</p>}
          </form>
          {messages.length ? <details><summary>{t("Suggested questions")}</summary>{prompts}</details> : <section><h2>{t("Suggested questions")}</h2>{prompts}</section>}
        </div>
      </div>
    </>
  );
}
