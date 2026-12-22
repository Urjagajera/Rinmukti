import { revalidatePath } from "next/cache";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import Credit, { type Portfolio } from "./Credit";

async function saveLimit(code: string, limitPaise: number | null) {
  "use server";
  if (!/^[A-Za-z0-9_-]{1,30}$/.test(code)) return "Buyer unavailable.";
  const result = await ownerPost("/api/owner/credit/" + encodeURIComponent(code), { limitPaise });
  if (!result.ok) return result.message ?? "Check your limit and try again.";
  revalidatePath("/credit");
  return "";
}

export default async function CreditPage({ searchParams }: { searchParams: Promise<{ buyer?: string }> }) {
  const { buyer } = await searchParams;
  const data = await ownerGet<Portfolio>("/api/owner/credit");
  return (
    <>
      <div className="topbar">
        <div>
          <h1>Buyer credit</h1>
          <p className="sub">
            Based on your own records through {data.asOf}. Only you decide whether to extend credit.
          </p>
        </div>
      </div>
      {data.buyers.length ? (
        <Credit data={data} initial={buyer} save={saveLimit} />
      ) : (
        <div className="card">Upload invoices to see buyer credit history.</div>
      )}
    </>
  );
}
