import { Only } from "@/components/Only";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import { day } from "@/components/owner";

type Plan = {
  id: number;
  name: string;
  bill: string;
  status: string;
  total: number;
  note: string | null;
  missed: string | null;
  schedule: { date: string; paise: number; remaining: number }[];
};
const money = (n: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(n / 100);

async function review(form: FormData) {
  "use server";
  const id = Number(form.get("id"));
  const approve = form.get("decision") === "approve";
  const result = await ownerPost(`/api/owner/installments/${id}`, { approve, note: form.get("note") });
  revalidatePath("/", "layout");
  redirect(
    result.ok
      ? `/installments?saved=${id}`
      : `/installments?error=${encodeURIComponent(result.message ?? "Unable to review request.")}`,
  );
}
export default async function Installments({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const plans = await ownerGet<Plan[]>("/api/owner/installments");
  const { saved, error } = await searchParams;
  const pending = plans.filter((p) => p.status === "pending").length;
  return (
    <>
      <div className="topbar">
        <div>
          <h1>Installments</h1>
          <p className="sub">
            {pending} awaiting review · {plans.filter((p) => p.status === "active").length} active
          </p>
        </div>
      </div>
      {saved && (
        <div role="status" className="banner good">
          Decision saved for request #{saved}. The buyer can see it on their payment page.
        </div>
      )}
      {error && (
        <div role="alert" className="banner critical">
          {error}
        </div>
      )}
      {!plans.length && (
        <section className="card">
          <h2>No requests yet</h2>
          <p>Buyers can request a payment plan from the invoice link in their reminder.</p>
        </section>
      )}
      <div
        style={{
          display: "grid",
          gap: 16,
          gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,360px),1fr))",
          alignItems: "start",
        }}
      >
        {plans.map((p) => (
          <section key={p.id} className="card">
            <div className="sub">
              #{p.id} · {p.bill} · <strong>{p.status}</strong>
            </div>
            <h2>{p.name}</h2>
            <p>
              {money(p.total)} in {p.schedule.length} payments
            </p>
            {p.schedule.map((s) => (
              <div
                key={s.date}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: 10,
                  flexWrap: "wrap",
                  borderTop: "1px solid var(--ring)",
                  padding: "10px 0",
                }}
              >
                <span>{day(s.date)}</span>
                <strong>{money(s.paise)}</strong>
                {p.status === "active" && <span>{s.remaining ? money(s.remaining) + " left" : "Paid"}</span>}
              </div>
            ))}
            {p.missed && <p>Missed on {day(p.missed)}. Check Calls for unpaid balances.</p>}
            {p.note && <p style={{ overflowWrap: "anywhere" }}>Your reply · {p.note}</p>}
            {p.status === "pending" && (
              <Only may="approve"><form action={review}>
                <input type="hidden" name="id" value={p.id} />
                <p className="sub">
                  Approval pauses reminders until a payment is missed. The invoice due date stays the same.
                </p>
                <label>
                  Reply to buyer (optional)
                  <input
                    name="note"
                    maxLength={300}
                    style={{ width: "100%", margin: "6px 0 12px" }}
                    placeholder="Suggest revised dates if declining"
                  />
                </label>
                <div style={{ display: "flex", gap: 10 }}>
                  <button name="decision" value="approve">
                    Approve plan
                  </button>
                  <button className="ghost" name="decision" value="decline">
                    Decline
                  </button>
                </div>
              </form></Only>
            )}
          </section>
        ))}
      </div>
    </>
  );
}
