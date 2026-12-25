import { Only } from "@/components/Only";
import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { day } from "@/components/owner";
import { inr } from "@/lib/format";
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
  const { tasks } = await ownerGet<{ tasks: OwnerTask[] }>("/api/owner/tasks");
  return (
    <>
      <div className="topbar">
        <div>
          <h1>Calls</h1>
          <Only may="collect"><Link href="/voice">Open voice agent →</Link>{" · "}</Only>
          <Link href="/installments">Review installment requests →</Link>
          <p className="sub">
            Reminders have done their part on these bills. They need a call or a decision from you.
          </p>
        </div>
      </div>
      {sp.done && <div className="banner good">Marked done. Your note is kept in the audit log.</div>}
      {sp.error && <div className="banner critical">{sp.error}</div>}

      {tasks.length === 0 ? (
        <div className="card">
          <p className="hint">Nobody to call right now.</p>
        </div>
      ) : (
        <div className="calls">
          {tasks.map((t) => {
            const pastLimit = t.msmedApplies && t.statutoryDueDate !== null;
            return (
              <div key={t.reminderId} id={`task-${t.reminderId}`}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
                  <div style={{ flex: "1 1 420px", minWidth: 0 }}>
                    <h2 style={{ marginBottom: 4 }}>
                      {t.buyerName} <span className="call-amt">{inr(t.outstanding)}</span>
                    </h2>
                    <p className="sub">
                      {t.invoiceNumber} · due {day(t.dueDate)} · phone{" "}
                      <a href={t.buyerPhone ? `tel:${t.buyerPhone}` : "/buyers"} style={{ whiteSpace: "nowrap" }}>
                        {t.buyerPhone ?? "not saved, add it"}
                      </a>{" "}
                      · <Link href={`/receivables?buyer=${encodeURIComponent(t.buyerCode)}`}>all their invoices</Link>
                    </p>
                    {t.missedPromise && (
                      <p style={{ marginTop: 6 }}>
                        They said they would pay by {day(t.missedPromise)}, and the full amount has not arrived.
                      </p>
                    )}
                    <p className="hint" style={{ marginTop: 6 }}>
                      {pastLimit
                        ? `MSMED limit: ${day(t.statutoryDueDate)}. Options: agree a date, offer part payment, or, once that date has passed, file a case on the MSME ODR portal; interest under s.16 runs from it.`
                        : "Options: agree a date, offer part payment, or stop supplying on credit until it is paid."}
                    </p>
                    <Only may="collect">{"url" in t.whatsapp ? (
                      <p style={{ marginTop: 10 }}>
                        <a className="button" href={t.whatsapp.url} target="_blank" rel="noreferrer">
                          Send on WhatsApp
                        </a>{" "}
                        <span className="hint">Opens your WhatsApp with their overdue bills and payment link written. You press send. If they reply STOP, record it under Buyers.</span>
                      </p>
                    ) : (
                      t.whatsapp.blocked !== "nothing_overdue" && (
                        <p className="hint" style={{ marginTop: 10 }}>
                          {t.whatsapp.blocked === "opted_out"
                            ? "This buyer asked to stop messages, so WhatsApp is not offered. A call is still possible."
                            : t.whatsapp.blocked === "no_phone"
                              ? "No WhatsApp button: this buyer has no phone number yet. Add it under "
                              : "No WhatsApp button: this buyer has not agreed to WhatsApp. If they have, record it under "}
                          {t.whatsapp.blocked !== "opted_out" && <Link href="/buyers">Buyers</Link>}
                        </p>
                      )
                    )}</Only>
                  </div>
                  <Only may="collect"><form action={markDone} style={{ display: "flex", gap: 8, alignItems: "end", flexWrap: "wrap" }}>
                    <input type="hidden" name="id" value={t.reminderId} />
                    <label>
                      What did you do?
                      <input name="note" required minLength={3} maxLength={1000} placeholder="Called; pays on Friday" style={{ display: "block", marginTop: 4, width: 240 }} />
                    </label>
                    <button type="submit">Mark done</button>
                  </form></Only>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
