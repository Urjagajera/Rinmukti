import { Status } from "@/components/charts";

/** Shown instead of case-level pages to executives, who see aggregates only. */
export function AggregatesOnly() {
  return (
    <div className="card">
      <h1>Not available for your role</h1>
      <p className="sub" style={{ marginTop: 8 }}>
        <Status level="warning">Executives see aggregate figures only.</Status> Borrower-level views (work queue, visit reviews,
        audit trail) are for Level-1 and Level-2 managers.
      </p>
    </div>
  );
}
