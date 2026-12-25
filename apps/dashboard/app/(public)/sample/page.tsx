import type { Metadata } from "next";
import { istToday } from "@/lib/format";
import { getPublicLabels } from "@/lib/lang";
import { sampleBills } from "@/lib/sample";
import { SampleWalk } from "./SampleWalk";

export const metadata: Metadata = { title: "Try a sample business · Rinmukti" };

export default async function SamplePage() {
  const { lang, date } = await getPublicLabels();
  const today = istToday();
  return <SampleWalk lang={lang} today={today} todayText={date(today)} bills={sampleBills(today).map((b) => ({ ...b, dueText: date(b.dueOn) }))}/>;
}
