import "server-only";
import { cookies, headers } from "next/headers";
import { API_URL } from "./api";
import { OWNER_COOKIE } from "./ownerApi";

/** The visitor's own browser, so the list of signed-in devices names it and not this server. */
export const browser = async () => ({ "user-agent": ((await headers()).get("user-agent") ?? "").slice(0, 500) });

/** Ends the sign-in at the API, not only in this browser. The cookie goes even when the API cannot be reached. */
export async function endSession() {
  const jar = await cookies();
  const token = jar.get(OWNER_COOKIE)?.value;
  if (!token) return;
  jar.delete(OWNER_COOKIE);
  await fetch(`${API_URL}/api/owner/me/signout`, {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: "{}", cache: "no-store", signal: AbortSignal.timeout(5000),
  }).catch(() => undefined);
}

export async function startSession(token: string) {
  await endSession(); // a second sign-in on one browser is still one device
  (await cookies()).set(OWNER_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 12 * 60 * 60,
  });
}
