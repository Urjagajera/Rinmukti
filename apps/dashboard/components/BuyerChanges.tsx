import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { BuyerChange, BuyerField } from "../../../packages/db/src/buyerDetails";
import { day } from "@/components/owner";
import type { Key } from "@/lib/i18n";
import { getLabels } from "@/lib/lang";
import { mayI } from "@/lib/me";
import { ownerPost } from "@/lib/ownerApi";
import { LANG_LABEL } from "@/lib/ownerTypes";

const LABEL: Record<BuyerField, Key> = { name: "Name", contact: "Contact person", phone: "Phone", email: "Email", gstin: "GSTIN", city: "City", language: "Language" };
const SHOWN = 20;

async function answer(id: number, value: string, back: string, form: FormData) {
  "use server";
  const r = await ownerPost(`/api/owner/buyer-changes/${Number(id)}`, { use: form.get("use") === "yes", value });
  revalidatePath("/", "layout");
  redirect(`${back}?${r.ok ? "answered=1" : `error=${encodeURIComponent(r.message ?? "Not saved")}`}`);
}

/** M84: details from a file or the books that differ from what is saved. Nothing changes until an owner answers. */
export async function BuyerChanges({ changes, back, named }: { changes: BuyerChange[]; back: string; /** On a page about many buyers. */ named?: boolean }) {
  if (!changes.length) return null;
  const { lang, t, say } = await getLabels();
  const owner = await mayI("approve");
  const show = (c: BuyerChange, v: string | null) => (v === null ? "–" : c.field === "language" ? say(LANG_LABEL[v] ?? v) : v);
  return <section className="card buyer-changes" aria-labelledby="buyer-changes">
    <h2 id="buyer-changes">{t("Changes to review")}</h2>
    <p className="hint">{owner ? t("These details came from a file, your accounting software or the buyer. What you have saved stays until you choose.") : t("These details came from a file, the accounting software or the buyer. An owner decides which to use.")}</p>
    <ul>{changes.slice(0, SHOWN).map((c) => <li key={c.id}>
      <div>
        {named && <Link href={`/buyers/${encodeURIComponent(c.code)}`}><strong>{c.name}</strong></Link>}
        <dl><div><dt>{t("{detail} now", { detail: t(LABEL[c.field]) })}</dt><dd>{show(c, c.saved)}</dd></div>
          <div><dt>{t("New")}</dt><dd><strong>{show(c, c.value)}</strong></dd></div></dl>
        <span className="hint">{t("From {source}, {date}", { source: say(c.source), date: day(c.seenOn, lang) })}</span>
      </div>
      {owner && <form action={answer.bind(null, c.id, c.value, back)}>
        <button name="use" value="yes" aria-label={t("Use the new {detail} for {name}", { detail: t(LABEL[c.field]), name: c.name })}>{t("Use new")}</button>
        <button name="use" value="no" className="ghost" aria-label={t("Keep the saved {detail} for {name}", { detail: t(LABEL[c.field]), name: c.name })}>{t("Keep saved")}</button>
      </form>}
    </li>)}</ul>
    {changes.length > SHOWN && <p className="hint">{t("{n} more after these.", { n: changes.length - SHOWN })}</p>}
  </section>;
}
