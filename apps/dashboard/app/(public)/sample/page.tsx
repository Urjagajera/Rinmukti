import type { Metadata } from "next";
import { istToday } from "@/lib/format";
import { getPublicLabels } from "@/lib/lang";
import { SampleToday } from "./SampleToday";

export const metadata: Metadata = { title: "Try a sample business · Rinmukti" };

export default async function SamplePage() {
  const { lang } = await getPublicLabels();
  return <SampleToday key={lang} lang={lang} date={istToday()}/>;
}
