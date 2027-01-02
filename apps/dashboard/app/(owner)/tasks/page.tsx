import { ContactButton } from "@/components/ContactButton";
import { Advice } from "@/components/Advice";
import { Only } from "@/components/Only";
import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Find } from "@/components/Find";
import { day } from "@/components/owner";
import { inr } from "@/lib/format";
import { getLabels } from "@/lib/lang";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import type { OwnerTask } from "@/lib/ownerTypes";

async function markDone(formData: FormData) {
  "use server";
  const id = Number(formData.get("id"));
  const note = String(formData.get("note") ?? "");
  const r = await ownerPost(`/api/owner/tasks/${id}/done`, { note });
  revalidatePath("/", "layout");
  redirect(r.ok ? `/tasks?done=${id}` : `/tasks?error=${encodeURIComponent(r.message ?? "Not saved. Write a short note of what you did.")}`);
}

export default async function TasksPage({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const sp = await searchParams;
  const { lang, t, say } = await getLabels();
  const { tasks } = await ownerGet<{ tasks: OwnerTask[] }>("/api/owner/tasks");
  return (
    <>
      <div className="topbar">
        <div>
          <h1>{t("Calls")}</h1>
          <Only may="collect"><Link href="/voice">{t("Open voice agent")} →</Link>{" · "}</Only>
          <Link href="/installments">{t("Review installment requests")} →</Link>
          <p className="sub">
            {t("Reminders have done their part on these bills. They need a call or a decision from you.")}
          </p>
        </div>
      </div>
      {sp.done && <div role="status" className="banner good">{t("Marked done. Your note is kept in the audit log.")}</div>}
      {sp.error && <div role="alert" className="banner critical">{say(sp.error)}</div>}

      {tasks.length === 0 ? (
        <div className="card">
          <p className="hint">{t("Nobody to call right now.")}</p>
        </div>
      ) : (
        <Find label="Buyer, bill or phone" groups={[{ value: "missed", label: "Missed a promise" }, { value: "nophone", label: "No phone number" }]}><div className="calls">
          {tasks.map((task) => {
            const pastLimit = task.msmedApplies && task.statutoryDueDate !== null;
            return (
              <div key={task.reminderId} id={`task-${task.reminderId}`} data-find={[task.buyerName, task.buyerCode, task.invoiceNumber, task.buyerPhone].filter(Boolean).join(" ")}
                data-group={[task.missedPromise && "missed", !task.buyerPhone && "nophone"].filter(Boolean).join(" ")}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
                  <div style={{ flex: "1 1 420px", minWidth: 0 }}>
                    <h2 style={{ marginBottom: 4 }}>
                      {task.buyerName} <span className="call-amt">{inr(task.outstanding)}</span>
                    </h2>
                    <p className="sub">
                      {task.invoiceNumber} · {t("Due {date}", { date: day(task.dueDate, lang) })} · {t("phone")}{" "}
                      {!task.buyerPhone
                        ? <Link href={`/buyers/${encodeURIComponent(task.buyerCode)}?edit=1`}>{t("not saved, add it")}</Link>
                        : task.canCall ? <ContactButton id={task.reminderId} channel="call" label={task.buyerPhone}/>
                        : <span>{task.buyerPhone}</span>}{" "}
                      · <Link href={`/receivables?buyer=${encodeURIComponent(task.buyerCode)}`}>{t("all their invoices")}</Link>
                    </p>
                    {task.missedPromise && (
                      <p style={{ marginTop: 6 }}>
                        {t("They said they would pay by {date}, and the full amount has not arrived.", { date: day(task.missedPromise, lang) })}
                      </p>
                    )}
                    <p className="hint" style={{ marginTop: 6 }}>
                      {pastLimit
                        ? t("MSMED limit: {date}. Options: agree a date, offer part payment, or, once that date has passed, file a case on the MSME ODR portal; interest under s.16 runs from it.", { date: day(task.statutoryDueDate, lang) })
                        : t("Options: agree a date, offer part payment, or stop supplying on credit until it is paid.")}
                    </p>
                    {task.advice && <Advice a={task.advice} code={task.buyerCode} bills={[task.invoiceNumber]} />}
                    <Only may="collect">{"ready" in task.whatsapp ? (
                      <p style={{ marginTop: 10 }}>
                        <ContactButton id={task.reminderId} channel="whatsapp" label={t("Send on WhatsApp")}/>{" "}
                        <span className="hint">{t("Opens your WhatsApp with their overdue bills and payment link written. You press send. If they reply STOP, record it under Buyers.")}</span>
                      </p>
                    ) : (
                      task.whatsapp.blocked !== "nothing_overdue" && task.whatsapp.blocked !== "paused" && (
                        <p className="hint" style={{ marginTop: 10 }}>
                          {task.whatsapp.blocked === "opted_out"
                            ? t("They asked you to stop reminders.")
                            : task.whatsapp.blocked === "hours"
                              ? t("Wait until contact hours resume.")
                            : task.whatsapp.blocked === "no_phone"
                              ? t("No WhatsApp button: this buyer has no phone number yet. Add it under Buyers.")
                              : task.whatsapp.blocked === "limit"
                                ? t("No WhatsApp button: your limit for this buyer is reached.")
                                : task.whatsapp.blocked === "unsure"
                                  ? t("No WhatsApp button until you know whether the last message arrived.")
                                  : t("No WhatsApp button: this buyer has not agreed to WhatsApp. If they have, record it under Buyers.")}{" "}
                          {(task.whatsapp.blocked === "no_phone" || task.whatsapp.blocked === "no_consent") && <Link href="/buyers">{t("Buyers")}</Link>}
                        </p>
                      )
                    )}</Only>
                  </div>
                  <Only may="collect"><form action={markDone} style={{ display: "flex", gap: 8, alignItems: "end", flexWrap: "wrap" }}>
                    <input type="hidden" name="id" value={task.reminderId} />
                    <label>
                      {t("What did you do?")}
                      <input name="note" required minLength={3} maxLength={1000} placeholder={t("Called; pays on Friday")} style={{ display: "block", marginTop: 4, width: 240 }} />
                    </label>
                    <button type="submit">{t("Mark done")}</button>
                  </form></Only>
                </div>
              </div>
            );
          })}
        </div></Find>
      )}
    </>
  );
}
