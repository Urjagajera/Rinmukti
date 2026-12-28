import { cookies } from "next/headers";
import { API_URL } from "@/lib/api";
import { asLang, LANG_COOKIE } from "@/lib/i18n";
import { OWNER_COOKIE } from "@/lib/ownerApi";

/** Passes a recorded question to the owner API with the signed-in person's session. It is not kept here either. */
export async function POST(req: Request) {
  const jar = await cookies();
  const token = jar.get(OWNER_COOKIE)?.value;
  if (!token) return Response.json({}, { status: 401 });
  const r = await fetch(`${API_URL}/api/owner/ask/voice?lang=${asLang(jar.get(LANG_COOKIE)?.value)}`, {
    method: "POST", headers: { authorization: `Bearer ${token}` }, body: await req.arrayBuffer(), cache: "no-store",
  }).catch(() => null);
  return Response.json((await r?.json().catch(() => null)) ?? {}, { status: r?.status ?? 502, headers: { "Cache-Control": "private, no-store" } });
}
