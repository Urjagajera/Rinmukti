import { AggregatesOnly } from "@/components/RoleGate";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { confidenceLevel, Status } from "@/components/charts";
import { managerGet, managerPost } from "@/lib/api";
import { ist } from "@/lib/format";
import { RULE_LABEL, type FieldVisit, type Manager } from "@/lib/types";

async function decide(formData: FormData) {
  "use server";
  const visitId = Number(formData.get("visitId"));
  const decision = String(formData.get("decision"));
  const note = String(formData.get("note") ?? "").trim();
  const r = await managerPost(`/api/manager/reviews/${visitId}`, { decision, note });
  revalidatePath("/lender/reviews");
  redirect(r.ok ? `/lender/reviews?done=${visitId}` : `/lender/reviews?error=${encodeURIComponent(r.message ?? "Review not saved. Add a short note.")}`);
}

export default async function ReviewsPage({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const sp = await searchParams;
  const me = await managerGet<Manager>("/api/manager/me");
  if (me.role === "EXECUTIVE") return <AggregatesOnly />;
  const { visits } = await managerGet<{ visits: FieldVisit[] }>("/api/manager/reviews");
  return (
    <>
      <div className="topbar">
        <div>
          <h1>Visit reviews</h1>
          <p className="sub">
            Visits with low location confidence, or recorded offline when the server's rule check disagreed. Each decision is
            logged.
          </p>
        </div>
      </div>
      {sp.done && <div className="banner good">Review for visit #{sp.done} saved to the audit trail.</div>}
      {sp.error && <div className="banner critical">{sp.error}</div>}
      {visits.length === 0 ? (
        <div className="card">
          <Status level="good">No visits are waiting for review.</Status>
        </div>
      ) : (
        <div className="grid" style={{ gap: 12 }}>
          {visits.map((v) => (
            <form key={v.visitId} action={decide} className="card" style={{ display: "grid", gap: 10 }}>
              <input type="hidden" name="visitId" value={v.visitId} />
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                <div>
                  <strong>{v.borrowerName}</strong> · {v.city} <span className="hint">case #{v.caseId}</span>
                  <div className="sub">
                    {v.agentName} checked in {ist(v.at)} IST{v.capturedOffline ? " · recorded offline" : ""}
                    {v.distanceMeters !== null ? ` · ${v.distanceMeters} m from address` : ""}
                  </div>
                </div>
                <Status level={confidenceLevel(v.confidence)}>{v.confidence.toLowerCase()} confidence</Status>
              </div>
              <div>
                <div className="label" style={{ fontSize: 13, color: "var(--text-2)", fontWeight: 600 }}>Why it needs review</div>
                <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
                  {v.gateBlockedBy.map((r) => (
                    <li key={r}>
                      Recorded offline; the server's Compliance Gate check failed: {RULE_LABEL[r] ?? r}
                    </li>
                  ))}
                  {v.flags.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                  {v.gateBlockedBy.length === 0 && v.flags.length === 0 && <li>Flagged for review</li>}
                </ul>
              </div>
              <label>
                Note for the record
                <textarea name="note" required minLength={3} rows={2} style={{ width: "100%", marginTop: 4 }} placeholder="What you checked and why you decided" />
              </label>
              <div style={{ display: "flex", gap: 8 }}>
                <button type="submit" name="decision" value="ACCEPTED">
                  Accept visit
                </button>
                <button type="submit" name="decision" value="REJECTED" className="ghost">
                  Reject visit
                </button>
              </div>
            </form>
          ))}
        </div>
      )}
    </>
  );
}
