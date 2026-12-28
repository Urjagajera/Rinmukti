import { cookies } from "next/headers";
import { API_URL } from "@/lib/api";
import { asLang, LANG_COOKIE } from "@/lib/i18n";
import { OWNER_COOKIE } from "@/lib/ownerApi";

/** Passes a recorded question to the owner API with the signed-in person's session. It is not kept here either. */
export async function POST(req: Request) {
  const jar = await cookies();
  const token = jar.get(OWNER_COOKIE)?.value;
  if (!token) return Response.json({}, { status: 401 });
  if (Number(req.headers.get("content-length")) > 1_500_000) return Response.json({}, { status: 413 });
  // Passed on as it arrives, so the API checks the session and the size before anything is held in memory.
  const r = await fetch(`${API_URL}/api/owner/ask/voice?lang=${asLang(jar.get(LANG_COOKIE)?.value)}`, {
    method: "POST", headers: { authorization: `Bearer ${token}` }, body: req.body, duplex: "half", cache: "no-store",
  } as RequestInit).catch(() => null);
  return Response.json((await r?.json().catch(() => null)) ?? {}, { status: r?.status ?? 502, headers: { "Cache-Control": "private, no-store" } });
}
