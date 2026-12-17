import { Suspense } from "react";
import { BranchFilter } from "@/components/NavLinks";
import { AgeingBars, Status, Tile } from "@/components/charts";
import { FieldMap } from "@/components/FieldMap";
import { managerGet } from "@/lib/api";
import { inr, ist, pct } from "@/lib/format";
import { RULE_LABEL, type AgentRow, type FieldVisit, type Manager, type Overview } from "@/lib/types";

export default async function OverviewPage({ searchParams }: { searchParams: Promise<{ branch?: string }> }) {
  const { branch } = await searchParams;
  const q = branch ? `?branch=${encodeURIComponent(branch)}` : "";
  const me = await managerGet<Manager>("/api/manager/me");
  const caseLevel = me.role !== "EXECUTIVE";
  const [o, board, branches, field] = await Promise.all([
    managerGet<Overview>(`/api/manager/overview${q}`),
    managerGet<{ agents: AgentRow[] }>(`/api/manager/agents${q}`),
    managerGet<{ branches: Array<{ code: string; city: string }> }>("/api/manager/branches"),
    caseLevel ? managerGet<{ visits: FieldVisit[] }>(`/api/manager/field-visits${q ? `${q}&` : "?"}days=7`) : Promise.resolve(null),
  ]);
  const blockedShare = o.compliance.attempts7d ? o.compliance.blocked7d / o.compliance.attempts7d : null;

  return (
    <>
      <div className="topbar">
        <div>
          <h1>Overview</h1>
          <p className="sub">
            {o.scope.branch ? `Branch ${o.scope.branch}` : "All branches"} · as of {ist(o.scope.asOf)} IST · money counts only
            gateway-confirmed payments
          </p>
        </div>
        <Suspense>
          <BranchFilter branches={branches.branches} fixed={me.role === "L2_MANAGER" ? me.branchCode : null} />
        </Suspense>
      </div>

      {!o.audit.chainOk && (
        <div className="banner critical">
          <Status level="critical">Audit chain verification failed: records may have been altered.</Status>
        </div>
      )}

      <section className="grid tiles" aria-label="Key figures">
        <Tile label="Collection rate" value={pct(o.money.collectionRate)} note="Confirmed collections ÷ (collected + still overdue)" />
        <Tile label="Collected, last 30 days" value={inr(o.money.collected30d, { compact: true })} note={`${o.cost.recoveries30d} cases fully recovered`} />
        <Tile label="Overdue on open cases" value={inr(o.money.overdueOpen, { compact: true })} note={`${o.cases.open} open · ${o.cases.field} field · ${o.cases.digital} digital`} />
        <Tile
          label="Cost per recovery"
          value={o.cost.perRecovery === null ? "—" : inr(o.cost.perRecovery)}
          note="Estimate from assumed unit costs (30 days)"
        />
        <Tile
          label="Promises kept, last 30 days"
          value={pct(o.promises.keptRate)}
          note={
            o.promises.openEscalations > 0 ? (
              <Status level="warning">{`${o.promises.openEscalations} open escalations · ${o.promises.open} promises open`}</Status>
            ) : (
              `${o.promises.kept30d} kept · ${o.promises.broken30d} missed · ${o.promises.open} open`
            )
          }
        />
        <Tile
          label="Visits awaiting review"
          value={String(o.field.awaitingReview)}
          note={
            o.field.awaitingReview > 0 ? (
              <Status level="warning">Needs a manager decision</Status>
            ) : (
              <Status level="good">Nothing waiting</Status>
            )
          }
        />
      </section>

      <section className="grid two" style={{ marginTop: 16 }}>
        <div className="card">
          <h2>Ageing: overdue amount by RBI bucket</h2>
          <AgeingBars rows={o.ageing} />
          <p className="hint" style={{ marginTop: 8 }}>
            SMA-0 up to 30 days, SMA-1 31-60, SMA-2 61-90, NPA beyond. Figures after the dot are case counts.
          </p>
        </div>
        <div className="card">
          <h2>Compliance Gate, last 7 days</h2>
          <p style={{ margin: "0 0 10px" }}>
            <strong>{o.compliance.blocked7d}</strong> of {o.compliance.attempts7d} contact attempts were stopped before they happened
            {blockedShare !== null && <span className="sub"> ({pct(blockedShare)})</span>}.
          </p>
          <table>
            <thead>
              <tr>
                <th>Rule that stopped the contact</th>
                <th className="num">Times</th>
              </tr>
            </thead>
            <tbody>
              {o.compliance.topBlocks.length === 0 ? (
                <tr>
                  <td colSpan={2} className="hint">
                    No blocks in this period.
                  </td>
                </tr>
              ) : (
                o.compliance.topBlocks.map((b) => (
                  <tr key={b.rule}>
                    <td>{RULE_LABEL[b.rule] ?? b.rule}</td>
                    <td className="num">{b.count}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          <p className="hint" style={{ marginTop: 10 }}>
            Audit log: {o.audit.entries} entries,{" "}
            {o.audit.chainOk ? <Status level="good">hash chain verified</Status> : <Status level="critical">chain broken</Status>}
          </p>
        </div>
      </section>

      {field && (
        <section className="card" style={{ marginTop: 16 }}>
          <h2>Field activity, last 7 days</h2>
          <FieldMap visits={field.visits} />
        </section>
      )}

      <section className="card scroll-x" style={{ marginTop: 16 }}>
        <h2>Agent performance</h2>
        <p className="sub" style={{ marginTop: -6, marginBottom: 10 }}>
          Ranked only by payments the gateway confirmed in the last 30 days. Equal amounts share a rank; no confirmed money, no rank.
        </p>
        <table>
          <thead>
            <tr>
              <th className="num">Rank</th>
              <th>Agent</th>
              <th className="num">Confirmed (30d)</th>
              <th className="num">Open cases</th>
              <th className="num">Visits (7d)</th>
              <th className="num">Low-confidence visits</th>
              <th className="num">Contacts blocked</th>
            </tr>
          </thead>
          <tbody>
            {board.agents.map((a) => (
              <tr key={a.agentId}>
                <td className="num">{a.rank ?? "—"}</td>
                <td>
                  {a.name}
                  <div className="hint">
                    {a.employeeCode} · {a.agency ?? "Lender staff"}
                    {a.branch ? ` · ${a.branch}` : ""}
                  </div>
                </td>
                <td className="num">{inr(a.collected30d)}</td>
                <td className="num">{a.openCases}</td>
                <td className="num">{a.visits7d}</td>
                <td className="num">{a.lowConfidence7d > 0 ? <Status level="critical">{a.lowConfidence7d}</Status> : 0}</td>
                <td className="num">{a.blocked7d}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
