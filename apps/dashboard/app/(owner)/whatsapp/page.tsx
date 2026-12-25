import { getLabels } from "@/lib/lang";
import { Only } from "@/components/Only";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import { revalidatePath } from "next/cache";
import Chat, { type Desk } from "./Chat";

async function send(body: unknown) {
  "use server";
  const result = await ownerPost("/api/owner/whatsapp", body);
  if (!result.ok) return result.message ?? "Unable to save. Refresh the conversation.";
  revalidatePath("/", "layout");
  return "";
}
async function optIn(code: string) {
  "use server";
  if (!/^[A-Za-z0-9_-]{1,30}$/.test(code)) return "Choose a buyer.";
  const result = await ownerPost(`/api/owner/buyers/${code}/contact`, { whatsappOptIn: true });
  if (!result.ok) return result.message ?? "Could not record consent.";
  revalidatePath("/", "layout");
  return "";
}
export default async function WhatsAppPage({ searchParams }: { searchParams: Promise<{ invoice?: string }> }) {
  const { t } = await getLabels();
  const { invoice } = await searchParams;
  const id = Number(invoice);
  const data = await ownerGet<Desk>(
    "/api/owner/whatsapp" + (Number.isSafeInteger(id) && id > 0 ? "?invoice=" + id : ""),
  );
  const bill = data.bills.find((b) => b.id === id) ?? data.bills[0];
  return (
    <>
      <div className="topbar">
        <div>
          <h1>{t("WhatsApp agent")}</h1>
          <p className="sub">{t("Simulation only · No messages leave Rinmukti")}</p>
        </div>
      </div>
      <p className="banner">{t("Use fictional buyers. Conversations, consent, confirmed dates and STOP requests are saved for this business.")}</p>
      {bill ? (<Only may="collect" locked><Chat key={bill.id} data={data} bill={bill} send={send} optIn={optIn} /></Only>) : (<div className="card">{t("No open bills or conversations yet.")}</div>)}
    </>
  );
}
