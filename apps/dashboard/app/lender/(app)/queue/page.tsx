import { AggregatesOnly } from "@/components/RoleGate";
import { Suspense } from "react";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { BranchFilter } from "@/components/NavLinks";
import { managerGet, managerPost } from "@/lib/api";
import { inr } from "@/lib/format";
import { SMA_LABEL, type AgentRow, type Manager, type QueueItem } from "@/lib/types";

async function reassign(formData: FormData) {
  "use server";
  const caseId = Number(formData.get("caseId"));
  const agentId = Number(formData.get("agentId"));
  const back = String(formData.get("back") ?? "/lender/queue");
  const r = await managerPost(`/api/manager/cases/${caseId}/assign`, { agentId, reason: "Reassigned from work queue" });
  revalidatePath("/lender/queue");
  const sep = back.includes("?") ? "&" : "?";
  redirect(r.ok ? `${back}${sep}done=${caseId}` : `${back}${sep}error=${encodeURIComponent(r.message ?? "Reassignment refused")}`);
}

export default async function QueuePage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string; channel?: string; done?: string; error?: string }>;
}) {
  const sp = await searchParams;
  const params = new URLSearchParams();
  if (sp.branch) params.set("branch", sp.branch);
  if (sp.channel) params.set("channel", sp.channel);
  const me = await managerGet<Manager>("/api/manager/me");
  if (me.role === "EXECUTIVE") return <AggregatesOnly />;
  const [queue, board, branches] = await Promise.all([
    managerGet<{ items: QueueItem[] }>(`/api/manager/queue?${params}&limit=60`),
    managerGet<{ agents: AgentRow[] }>(`/api/manager/agents${sp.branch ? `?branch=${encodeURIComponent(sp.branch)}` : ""}`),
    managerGet<{ branches: Array<{ code: string; city: string }> }>("/api/manager/branches"),
  ]);
  const back = `/lender/queue${params.size ? `?${params}` : ""}`;
  const tab = (label: string, value: string | null) => {
    const p = new URLSearchParams(params);
    if (value) p.set("channel", value);
    else p.delete("channel");
    const active = (sp.channel ?? null) === value;
    return (
      <a href={`/lender/queue${p.size ? `?${p}` : ""}`} className="pill" style={active ? { borderColor: "var(--brand)", color: "var(--text)", fontWeight: 600 } : undefined}>
        {label}
      </a>
    );
  };

  return (
    <>
      <div className="topbar">
        <div>
          <h1>Work queue</h1>
          <p className="sub">Open cases, highest priority first. Every score shows why it ranks where it does.</p>
        </div>
        <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          {tab("All", null)}
          {tab("Field", "FIELD")}
          {tab("Digital", "DIGITAL")}
          <Suspense>
            <BranchFilter branches={branches.branches} fixed={me.role === "L2_MANAGER" ? me.branchCode : null} />
          </Suspense>
        </div>
      </div>
      {sp.done && <div className="banner good">Case #{sp.done} reassigned. The change is in the audit trail.</div>}
      {sp.error && <div className="banner critical">{sp.error}</div>}
      <div className="card scroll-x">
        <table>
          <thead>
            <tr>
              <th className="num">#</th>
              <th>Borrower</th>
              <th className="num">Priority</th>
              <th>Why</th>
              <th className="num">Overdue</th>
              <th>Bucket</th>
              <th>Channel</th>
              <th>Assigned to</th>
            </tr>
          </thead>
          <tbody>
            {queue.items.map((c, i) => {
              const sameBranch = board.agents.filter((a) => a.branch === c.branch);
              return (
                <tr key={c.caseId}>
                  <td className="num">{i + 1}</td>
                  <td>
                    {c.borrowerName}
                    <div className="hint">
                      {c.accountNumber} · {c.city} · <span style={{ whiteSpace: "nowrap" }}>{c.phoneMasked}</span>
                    </div>
                  </td>
                  <td className="num">
                    {c.priority.toFixed(1)}
                    <div className="hint">
                      risk {c.riskScore.toFixed(0)} {c.riskBand.toLowerCase()}
                    </div>
                  </td>
                  <td style={{ maxWidth: 320 }}>
                    <span className="hint" style={{ color: "var(--text-2)" }}>
                      {c.reasons.slice(0, 3).join("; ")}
                    </span>
                  </td>
                  <td className="num">{inr(c.overdueAmount)}</td>
                  <td>
                    {SMA_LABEL[c.smaBucket]} <span className="hint">{c.dpd}d</span>
                  </td>
                  <td>{c.channel === "FIELD" ? "Field" : "Digital"}</td>
                  <td>
                    {sameBranch.length > 0 ? (
                      <form action={reassign} style={{ display: "flex", gap: 6 }}>
                        <input type="hidden" name="caseId" value={c.caseId} />
                        <input type="hidden" name="back" value={back} />
                        <select name="agentId" defaultValue={c.assignedAgent?.id ?? ""} aria-label={`Agent for case ${c.caseId}`}>
                          {!c.assignedAgent && <option value="">Unassigned</option>}
                          {sameBranch.map((a) => (
                            <option key={a.agentId} value={a.agentId}>
                              {a.name} ({a.openCases})
                            </option>
                          ))}
                        </select>
                        <button type="submit" className="ghost" style={{ padding: "4px 10px" }}>
                          Assign
                        </button>
                      </form>
                    ) : (
                      <span className="hint">{c.assignedAgent?.name ?? "No agent in branch"}</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
