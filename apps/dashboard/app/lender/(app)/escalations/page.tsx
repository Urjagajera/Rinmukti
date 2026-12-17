import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Status } from "@/components/charts";
import { AggregatesOnly } from "@/components/RoleGate";
import { managerGet, managerPost } from "@/lib/api";
import { inr, ist } from "@/lib/format";
import type { Manager } from "@/lib/types";

interface Escalation {
  id: number;
  caseId: number;
  kind: "BROKEN_PROMISE" | "DISPUTE";
  owner: "AGENT" | "L2_MANAGER" | "L1_MANAGER";
  nextAction: string;
  createdAt: string;
  borrowerName: string;
  city: string;
  branch: string;
  assignedAgent: string | null;
  overdueAmount: number;
  promise: { amountPaise: number; promisedDate: string; paidPaise: number; status: string } | null;
  dispute: { reason: string; note: string } | null;
  canResolve: boolean;
}

const OWNER_LABEL = { AGENT: "Agent follow-up", L2_MANAGER: "Branch manager", L1_MANAGER: "Level-1 manager (grievance)" } as const;
const REASON_LABEL: Record<string, string> = {
  ALREADY_PAID: "Says already paid",
  AMOUNT_WRONG: "Disputes the amount",
  NOT_MY_LOAN: "Denies the loan",
  HARASSMENT: "Complaint about recovery conduct",
  OTHER: "Other",
};

async function resolve(formData: FormData) {
  "use server";
  const id = Number(formData.get("id"));
  const note = String(formData.get("note") ?? "").trim();
  const outcome = formData.get("outcome");
  const r = await managerPost(`/api/manager/escalations/${id}/resolve`, {
    note,
    ...(outcome ? { disputeOutcome: String(outcome) } : {}),
  });
  revalidatePath("/lender/escalations");
  redirect(r.ok ? `/lender/escalations?done=${id}` : `/lender/escalations?error=${encodeURIComponent(r.message ?? "Not saved. Add a short note.")}`);
}

export default async function EscalationsPage({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const sp = await searchParams;
  const me = await managerGet<Manager>("/api/manager/me");
  if (me.role === "EXECUTIVE") return <AggregatesOnly />;
  const { escalations } = await managerGet<{ escalations: Escalation[] }>("/api/manager/escalations");

  return (
    <>
      <div className="topbar">
        <div>
          <h1>Escalations</h1>
          <p className="sub">
            Broken promises to pay and borrower disputes, each with the next action and who owns it. Closing one is logged.
          </p>
        </div>
      </div>
      {sp.done && <div className="banner good">Escalation #{sp.done} closed and recorded in the audit trail.</div>}
      {sp.error && <div className="banner critical">{sp.error}</div>}
      {escalations.length === 0 ? (
        <div className="card">
          <Status level="good">No open escalations.</Status>
        </div>
      ) : (
        <div className="grid" style={{ gap: 12 }}>
          {escalations.map((e) => (
            <form key={e.id} action={resolve} className="card" style={{ display: "grid", gap: 10 }}>
              <input type="hidden" name="id" value={e.id} />
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                <div>
                  <strong>{e.borrowerName}</strong> · {e.city} <span className="hint">case #{e.caseId} · {e.branch}</span>
                  <div className="sub">
                    {e.kind === "DISPUTE" ? "Dispute" : "Promise to pay missed"} · raised {ist(e.createdAt)} IST · agent{" "}
                    {e.assignedAgent ?? "unassigned"} · {inr(e.overdueAmount)} overdue
                  </div>
                </div>
                <Status level={e.owner === "AGENT" ? "warning" : "critical"}>{OWNER_LABEL[e.owner]}</Status>
              </div>
              {e.promise && (
                <div>
                  Promised {inr(e.promise.amountPaise / 100)} by {e.promise.promisedDate}; confirmed since then{" "}
                  {inr(e.promise.paidPaise / 100)} ({e.promise.status.toLowerCase().replace("_", " ")})
                </div>
              )}
              {e.dispute && (
                <div>
                  <strong>{REASON_LABEL[e.dispute.reason] ?? e.dispute.reason}:</strong> {e.dispute.note}
                  <div className="hint">Recovery contact is on hold while this dispute is open.</div>
                </div>
              )}
              <div>
                <div style={{ fontSize: 13, color: "var(--text-2)", fontWeight: 600 }}>Next action</div>
                {e.nextAction}
              </div>
              {e.canResolve ? (
                <>
                  {e.kind === "DISPUTE" && (
                    <label>
                      Outcome
                      <select name="outcome" required defaultValue="" style={{ display: "block", marginTop: 4 }}>
                        <option value="" disabled>
                          Choose
                        </option>
                        <option value="UPHELD">Upheld: borrower was right</option>
                        <option value="REJECTED">Rejected: dues stand</option>
                      </select>
                    </label>
                  )}
                  <label>
                    What was done
                    <textarea name="note" required minLength={3} rows={2} style={{ width: "100%", marginTop: 4 }} />
                  </label>
                  <div>
                    <button type="submit">Close escalation</button>
                  </div>
                </>
              ) : (
                <p className="hint">This one is for the Level-1 manager; you can see it but not close it.</p>
              )}
            </form>
          ))}
        </div>
      )}
    </>
  );
}
