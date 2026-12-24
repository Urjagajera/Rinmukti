import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { asLang, LANG_COOKIE, LANGS, type Lang } from "@/lib/i18n";
import { getLabels } from "@/lib/lang";

async function choose(fd: FormData) {
  "use server";
  (await cookies()).set(LANG_COOKIE, asLang(String(fd.get("lang"))), { path: "/", maxAge: 31_536_000, sameSite: "lax" });
  revalidatePath("/", "layout");
}

/** Each language is named in itself, so it can be found by someone who cannot read the current one. */
export async function LanguagePicker() {
  const { lang, t } = await getLabels();
  return <form action={choose} className="languages" role="group" aria-label={t("Language")}>
    {(Object.keys(LANGS) as Lang[]).map((l) => <button key={l} type="submit" name="lang" value={l} lang={l} aria-pressed={l === lang}>{LANGS[l]}</button>)}
  </form>;
}
