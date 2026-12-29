import { getLabels } from "@/lib/lang";
import { revalidatePath } from "next/cache";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import { mayI } from "@/lib/me";
import type { BuyerPassport } from "../../../../../packages/db/src/buyerPassport";
import type { OrderCash } from "../../../../../packages/db/src/orderCash";
import Credit, { type Portfolio } from "./Credit";
import { OrderCheck } from "./OrderCheck";

async function saveLimit(code: string, limitPaise: number | null) {
  "use server";
  if (!/^[A-Za-z0-9_-]{1,30}$/.test(code)) return "Buyer unavailable.";
  const result = await ownerPost("/api/owner/credit/" + encodeURIComponent(code), { limitPaise });
  if (!result.ok) return result.message ?? "Check your limit and try again.";
  revalidatePath("/credit");
  return "";
}

export default async function CreditPage({ searchParams }: { searchParams: Promise<{ buyer?: string } & Record<string, string | undefined>> }) {
  const { lang, t, say } = await getLabels();
  const { buyer, ...asked } = await searchParams;
  const mayCash = await mayI("cashRead");
  const data = await ownerGet<Portfolio>("/api/owner/credit");
  // An order to check comes in the address, so it can be opened again and nothing has to be saved.
  const toCheck = buyer && (await mayI("creditWrite")) && data.buyers.some((b) => b.code === buyer)
    ? (await ownerGet<BuyerPassport>(`/api/owner/buyers/${encodeURIComponent(buyer)}/passport`)).reviews.filter((r) => r.state === "open" || r.state === "reviewing").length : 0;
  const complete = mayCash && buyer && asked.order && asked.cost && asked.costOn && asked.restOn;
  const result = complete ? await ownerGet<OrderCash | { refused: string }>(`/api/owner/credit/${encodeURIComponent(buyer)}/order?${new URLSearchParams(
    Object.entries({ order: asked.order!, cost: asked.cost!, costOn: asked.costOn!, restOn: asked.restOn!, advance: asked.advance ?? "", advanceOn: asked.advanceOn ?? "" }))}`, (refused) => ({ refused })) : null;
  const answer = result && ("refused" in result ? <div role="alert" className="banner critical">{say(result.refused)}</div> : <OrderCheck d={result} lang={lang} buyer={buyer!} toCheck={toCheck}/>);
  return (
    <>
      <div className="topbar">
        <div>
          <h1>{t("Buyer credit")}</h1>
          <p className="sub">{t("Based on your own records through {asOf}. Only you decide whether to extend credit.", { asOf: data.asOf })}</p>
        </div>
      </div>
      {data.buyers.length ? (<Credit data={data} initial={buyer} save={saveLimit} mayCash={mayCash} asked={buyer ? { code: buyer, values: asked, answer } : undefined} />) : (<div className="card">{t("Upload invoices to see buyer credit history.")}</div>)}
    </>
  );
}
