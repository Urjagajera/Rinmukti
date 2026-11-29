import { AggregatesOnly } from "@/components/RoleGate";
import { Status } from "@/components/charts";
import { managerGet } from "@/lib/api";
import { ist } from "@/lib/format";
import type { AuditEntry, Manager } from "@/lib/types";

interface Trail {
  chain: { ok: boolean; entries: number; brokenAt: number | null; problem: string | null };
  entries: AuditEntry[];
}

function summary(e: AuditEntry): string {
  const p = (e.payload ?? {}) as Record<string, unknown>;
  switch (e.action) {
    case "contact.allowed":
    case "contact.blocked": {
      const blocked = Array.isArray(p.blockedBy) && p.blockedBy.length ? ` (${(p.blockedBy as string[]).join(", ")})` : "";
      return `${String(p.channel ?? "")} to ${String(p.target ?? "").toLowerCase()}${blocked}`;
    }
    case "payment.confirmed":
      return `₹${(Number(p.amountPaise ?? 0) / 100).toLocaleString("en-IN")} via ${String(p.method ?? "?")}, receipt ${String(p.receiptNo ?? "")}`;
    case "visit.checked_in":
      return `${String(p.confidence ?? "").toLowerCase()} confidence${p.needsReview ? ", sent for review" : ""}`;
    case "visit.reviewed":
      return `${String(p.decision ?? "").toLowerCase()}: ${String(p.note ?? "")}`;
    case "case.reassigned":
      return `agent ${String(p.fromAgentId ?? "none")} → ${String(p.toAgentId ?? "")}`;
    case "intake.batch":
      return `${String(p.casesCreated ?? 0)} created, ${String(p.casesUpdated ?? 0)} updated, ${String(p.rejected ?? 0)} rejected`;
    default:
      return "";
  }
}

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ caseId?: string }> }) {
  const { caseId } = await searchParams;
  const me = await managerGet<Manager>("/api/manager/me");
  if (me.role === "EXECUTIVE") return <AggregatesOnly />;
  const validId = caseId && /^\d+$/.test(caseId) ? caseId : undefined;
  const trail = await managerGet<Trail>(`/api/manager/audit${validId ? `?caseId=${validId}` : ""}`);

  return (
    <>
      <div className="topbar">
        <div>
          <h1>Audit trail</h1>
          <p className="sub">Append-only log. Each entry's fingerprint includes the previous one, so any edit or deletion is detected.</p>
        </div>
        <form style={{ display: "flex", gap: 8, alignItems: "end" }}>
          <label>
            Case number
            <input name="caseId" defaultValue={validId ?? ""} inputMode="numeric" style={{ display: "block", width: 140, marginTop: 4 }} />
          </label>
          <button type="submit">Show</button>
        </form>
      </div>

      <div className={`banner ${trail.chain.ok ? "good" : "critical"}`}>
        {trail.chain.ok ? (
          <Status level="good">All {trail.chain.entries} entries verified: the hash chain is unbroken.</Status>
        ) : (
          <Status level="critical">
            Chain broken at entry {trail.chain.brokenAt}: {trail.chain.problem}
          </Status>
        )}
      </div>

      {!validId && me.role === "L2_MANAGER" ? (
        <div className="card hint">Enter a case number from your branch to see its full trail.</div>
      ) : (
        <div className="card scroll-x">
          <h2>{validId ? `Case #${validId}` : "Latest entries, all cases"}</h2>
          <table>
            <thead>
              <tr>
                <th className="num">Entry</th>
                <th>When (IST)</th>
                <th>Who</th>
                <th>What</th>
                <th>Details</th>
                <th>Fingerprint ← previous</th>
              </tr>
            </thead>
            <tbody>
              {trail.entries.length === 0 ? (
                <tr>
                  <td colSpan={6} className="hint">
                    Nothing recorded.
                  </td>
                </tr>
              ) : (
                trail.entries.map((e) => (
                  <tr key={e.seq}>
                    <td className="num">{e.seq}</td>
                    <td style={{ whiteSpace: "nowrap" }}>{ist(e.at)}</td>
                    <td>{e.actor}</td>
                    <td>
                      {e.action}
                      {e.entityType === "case" && !validId && <div className="hint">case #{e.entityId}</div>}
                    </td>
                    <td>{summary(e)}</td>
                    <td className="mono">
                      {e.hash.slice(0, 10)}… ← {e.prevHash.slice(0, 10)}…
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
