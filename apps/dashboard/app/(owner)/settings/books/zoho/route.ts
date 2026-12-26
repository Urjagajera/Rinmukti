import { revalidatePath } from "next/cache";
import { ownerPost } from "@/lib/ownerApi";

/** Zoho sends the owner back here. The API checks that this sign-in started it. */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const code = q.get("code"), state = q.get("state");
  const r = code && state ? await ownerPost("/api/owner/books/zoho/finish", { code, state }) : { ok: false, message: "Zoho Books did not give access. Press Connect to try again." };
  revalidatePath("/", "layout");
  return new Response(null, { status: 303, headers: { Location: `/settings/books?${r.ok ? "done=connected" : `error=${encodeURIComponent(r.message ?? "Try again.")}`}` } });
}
