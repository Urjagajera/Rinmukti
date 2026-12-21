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
          <h1>Your tasks</h1>
          <p className="sub">
            Invoices where automatic reminders have done their part. Rinmukti never escalates on its own: these need a call or a
            decision from you.
          </p>
        </div>
      </div>
      {sp.done && <div className="banner good">Task marked done. Your note is kept in the audit log.</div>}
      {sp.error && <div className="banner critical">{sp.error}</div>}

      {tasks.length === 0 ? (
        <div className="card">
          <p className="hint">Nothing waiting for you.</p>
        </div>
      ) : (
        <div className="grid" style={{ gap: 12 }}>
          {tasks.map((t) => {
            const pastLimit = t.msmedApplies && t.statutoryDueDate !== null;
            return (
              <div key={t.reminderId} className="card">
                <div style={{ display: "flex", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
                  <div>
                    <h2 style={{ marginBottom: 4 }}>
                      Call {t.buyerName} about {t.invoiceNumber}
                    </h2>
                    <p className="sub">
                      {inr(t.outstanding)} owed · due {day(t.dueDate)} · phone{" "}
                      <a href={`tel:${t.buyerPhone}`} style={{ whiteSpace: "nowrap" }}>
                        {t.buyerPhone}
                      </a>{" "}
                      · <Link href={`/receivables?buyer=${encodeURIComponent(t.buyerCode)}`}>all their invoices</Link>
                    </p>
                    <p className="hint" style={{ marginTop: 6 }}>
                      {pastLimit
                        ? `MSMED limit: ${day(t.statutoryDueDate)}. Options: agree a date, offer part payment, or, once that date has passed, file a case on the MSME ODR portal; interest under s.16 runs from it.`
                        : "Options: agree a date, offer part payment, or stop supplying on credit until it is paid."}
                    </p>
                  </div>
                  <form action={markDone} style={{ display: "flex", gap: 8, alignItems: "end", flexWrap: "wrap" }}>
                    <input type="hidden" name="id" value={t.reminderId} />
                    <label>
                      What did you do?
                      <input name="note" required minLength={3} maxLength={1000} placeholder="Called; pays on Friday" style={{ display: "block", marginTop: 4, width: 240 }} />
                    </label>
                    <button type="submit">Mark done</button>
                  </form>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
