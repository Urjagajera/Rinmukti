import { redirect } from "next/navigation";

/** Moved into Today. Kept for saved links. */
export default function BriefingPage(): never {
  redirect("/?briefing=open#briefing");
}
