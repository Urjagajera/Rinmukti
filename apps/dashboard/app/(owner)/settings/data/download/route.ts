import { cookies } from "next/headers";
import { OWNER_COOKIE, ownerFile } from "@/lib/ownerApi";

/** A POST, so the PIN is never part of an address. */
export async function POST(request: Request) {
  const back = (q: string) => new Response(null, { status: 303, headers: { Location: q } });
  if (!(await cookies()).get(OWNER_COOKIE)) return back("/login?expired=1");
  const pin = String((await request.formData()).get("pin") ?? "");
  const file = await ownerFile("/api/owner/data/export", { pin });
  return file.ok ? file : back(`/settings/data?error=${encodeURIComponent(await file.text())}`);
}
