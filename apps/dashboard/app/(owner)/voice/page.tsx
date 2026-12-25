import { Only } from "@/components/Only";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import { revalidatePath } from "next/cache";
import VoiceDesk, { type Desk } from "./VoiceDesk";

async function update(body: unknown) {
  "use server";
  const result = await ownerPost("/api/owner/voice", body);
  if (!result.ok) return result.message ?? "Check the selected bill, time and permission.";
  revalidatePath("/voice");
  return "";
}

export default async function VoicePage() {
  const data = await ownerGet<Desk>("/api/owner/voice");
  return <Only may="collect" locked><VoiceDesk data={data} update={update} /></Only>;
}
