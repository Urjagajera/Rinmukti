import "server-only";
import { cookies } from "next/headers";
import { asLang, LANG_COOKIE, translator } from "./i18n";

/** The reader's language and its labels, for server components. */
export async function getLabels() {
  const lang = asLang((await cookies()).get(LANG_COOKIE)?.value);
  return { lang, t: translator(lang) };
}
