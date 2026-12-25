"use client";
import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { questions, type Answer } from "../../../../../packages/core/src/ask";
import styles from "./ask.module.css";

export default function Assistant({ ask }: { ask: (question: string, suggestId?: string) => Promise<Answer | null> }) {
  const [value, setValue] = useState("");
  const [result, setResult] = useState<{ question: string; answer: Answer | null } | null>(null);
  const [pending, start] = useTransition();
  const output = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!result || pending || !output.current) return;
    const rect = output.current.getBoundingClientRect();
    if (rect.top < 0 || rect.top > window.innerHeight - 150) output.current.scrollIntoView({ block: "start" });
  }, [result, pending]);
  function submit(input: string, suggestId?: string) {
    const question = input.trim();
    if (!question || pending) return;
    setValue(question);
    start(async () => {
      const answer = await ask(question, suggestId).catch(() => null);
      setResult({ question, answer });
    });
  }
  const data = result?.answer;
  return (
    <div className={styles.wrap}>
      <header>
        <h1>Ask Rinmukti</h1>
        <p className="sub">
          Check your business records. Asking a question never contacts a buyer or changes your books.
        </p>
      </header>
      <form
        className={styles.form}
        onSubmit={(e) => {
          e.preventDefault();
          submit(value);
        }}
      >
        <label htmlFor="question">Your question</label>
        <div>
          <input
            id="question"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            maxLength={240}
            required
            placeholder="How much is overdue?"
            autoComplete="off"
            disabled={pending}
          />
          <button disabled={pending || !value.trim()}>Ask</button>
        </div>
        <span className="hint">For one buyer, type “Buyer” followed by their code, for example “Buyer B001”.</span>
      </form>
      <div ref={output} aria-live="polite" aria-busy={pending}>
        {pending ? (
          <p>Checking your records…</p>
        ) : (
          result &&
          (!data ? (
            <p role="alert" className="banner critical">I couldn’t load your records. Please try again.</p>
          ) : (
            <section className={`card ${styles.answer}`}>
              <div className={styles.meta}>
                <strong>{result.question}</strong>
                <span>As of {data.asOf} IST</span>
              </div>
              <h2>{data.headline}</h2>
              <p className="sub">{data.detail}</p>
              {data.aiOptions && (
                <div>
                  <p className="hint">
                    AI matching shares the question above with {data.aiOptions.join(", then ")} if needed.
                    Leave out names and private details. Your business records stay here.
                  </p>
                  <button className="ghost" onClick={() => submit(result.question, crypto.randomUUID())}>
                    Suggest a question with AI
                  </button>
                </div>
              )}
              {data.suggestion && (
                <div>
                  <p className="hint">Suggested by {data.suggestion.provider}</p>
                  <button onClick={() => submit(questions[data.suggestion!.topic])}>
                    {questions[data.suggestion.topic]}
                  </button>
                </div>
              )}
              {data.records.length > 0 && (
                <ul>
                  {data.records.map((row, i) => (
                    <li key={i}>
                      <Link href={row.href}>
                        <strong>{row.label}</strong>
                        <span>{row.detail}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              {data.source && <Link href={data.source.href}>{data.source.label} →</Link>}
            </section>
          ))
        )}
      </div>
      <section>
        <h2>Suggested questions</h2>
        <div className={styles.prompts}>
          {Object.values(questions).map((q) => (
            <button className="ghost" key={q} disabled={pending} onClick={() => submit(q)}>
              {q}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
