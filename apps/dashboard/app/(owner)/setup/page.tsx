import { getLabels } from "@/lib/lang";
import { Only } from "@/components/Only";
import { revalidatePath } from "next/cache";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import type { ProposedRule, SetupAnswers } from "../../../../../packages/core/src/setup";
import { SetupForm } from "./SetupForm";

async function send(path: string, answers: SetupAnswers) {
  const r = await ownerPost<{ rules: ProposedRule[] }>(path, answers);
  return r.ok && r.data ? { rules: r.data.rules } : { error: r.message ?? "Check your answers. Something is not in the right form." };
}
async function preview(answers: SetupAnswers) {
  "use server";
  return send("/api/owner/setup/preview", answers);
}
async function approve(answers: SetupAnswers) {
  "use server";
  const r = await send("/api/owner/setup", answers);
  if (!r.error) revalidatePath("/", "layout");
  return r;
}

export default async function SetupPage() {
  const { t } = await getLabels();
  const s = await ownerGet<{ approved: boolean; answers: SetupAnswers; business: { udyam: boolean; size: string; isTrader: boolean } }>("/api/owner/setup");
  return <>
    <div className="topbar"><div>
      <h1>{s.approved ? t("Your business setup") : t("Set up your business")}</h1>
      <p className="sub">{t("Your answers become your rules. Skip anything you are not sure about. You see every rule before it is used.")}</p>
    </div></div>
    <Only may="rulesWrite" locked><SetupForm start={s.answers} business={s.business} approved={s.approved} preview={preview} approve={approve} /></Only>
  </>;
}
