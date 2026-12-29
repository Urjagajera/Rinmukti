import { mayI } from "@/lib/me";
import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Only } from "@/components/Only";
import { getLabels } from "@/lib/lang";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import type { SettingsResponse } from "@/lib/ownerTypes";
import { DetailsForm, type DetailsState } from "../[code]/DetailsForm";
import { readForm } from "../[code]/readForm";

async function addBuyer(_: DetailsState, fd: FormData): Promise<DetailsState> {
  "use server";
  const values = readForm(fd);
  const r = await ownerPost<{ code: string }>("/api/owner/buyers", values);
  if (!r.ok) return { error: r.message ?? "Not saved", values };
  revalidatePath("/", "layout");
  redirect(`/buyers/${encodeURIComponent(r.data!.code)}?saved=new`);
}

export default async function NewBuyerPage() {
  const { t } = await getLabels();
  const { settings } = await ownerGet<SettingsResponse>("/api/owner/settings");
  return (
    <>
      <p className="crumb"><Link href="/buyers">{t("Buyers")}</Link> / {t("New")}</p>
      <div className="topbar"><h1>{t("Add a buyer")}</h1></div>
      <Only may="contacts" locked><DetailsForm business={await mayI("creditWrite") ? {} : undefined} adding save={addBuyer}
        initial={{ name: null, contact: null, phone: null, email: null, gstin: null, city: null, language: settings.billing.language ?? "en" }}/></Only>
      <p className="hint">{t("Many buyers?")} <Link href="/upload">{t("Upload your bills and they are added.")}</Link></p>
    </>
  );
}
