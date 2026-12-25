"use client";
import { createContext, useContext } from "react";
import { sayIn, translator, type Lang } from "@/lib/i18n";

/** The signed-in person's language, for components that run in the browser. Server pages use getLabels(). */
const LangContext = createContext<Lang>("en");
export function LabelsProvider({ lang, children }: { lang: Lang; children: React.ReactNode }) {
  return <LangContext value={lang}>{children}</LangContext>;
}
export function useLabels() {
  const lang = useContext(LangContext);
  return { lang, t: translator(lang), say: sayIn(lang) };
}
