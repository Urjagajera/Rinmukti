import "server-only";
import { cookies } from "next/headers";
import { asLang, LANG_COOKIE, localize, translator, type Lang } from "./i18n";
import { publicTranslator } from "./i18nPublic";

/** The reader's language and its labels, for server components. */
export async function getLabels() {
  const lang = asLang((await cookies()).get(LANG_COOKIE)?.value);
  return { lang, t: translator(lang), say: (text: string) => localize(text, lang) };
}

/** The same for the pages anyone can open. */
export async function getPublicLabels() {
  const lang = asLang((await cookies()).get(LANG_COOKIE)?.value);
  const date = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(LOCALE[lang], { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return { lang, t: publicTranslator(lang), date };
}
const LOCALE: Record<Lang, string> = { en: "en-IN", hi: "hi-IN-u-nu-latn", gu: "gu-IN-u-nu-latn" };
