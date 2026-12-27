import "server-only";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { API_URL } from "./api";
import { asLang, LANG_COOKIE, localize } from "./i18n";

/** The business owner's session. */
export const OWNER_COOKIE = "rmk_owner";

/** Server-side GET against the owner API with the signed-in owner's token. `refused` says what to return when a rule does not allow it. */
export async function ownerGet<T>(path: string, refused?: (message: string) => T): Promise<T> {
  const token = (await cookies()).get(OWNER_COOKIE)?.value;
  if (!token) redirect("/login");
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { headers: { authorization: `Bearer ${token}` }, cache: "no-store" });
  } catch {
    throw new Error(`The Rinmukti API at ${API_URL} is not reachable. Start it with: npm run api`);
  }
  if (res.status === 401) redirect("/login?expired=1");
  if (res.status === 404) notFound();
  if (res.status === 403) redirect(((await res.json().catch(() => ({}))) as { error?: string }).error === "change_pin" ? "/change-pin" : "/no-access");
  if (res.status === 409 && refused) return refused(((await res.json().catch(() => ({}))) as { message?: string }).message ?? "");
  if (!res.ok) throw new Error(`API error ${res.status}`);
  return (await res.json()) as T;
}

export async function ownerPost<T = unknown>(path: string, body: unknown): Promise<{ ok: boolean; status: number; message?: string; data?: T }> {
  const token = (await cookies()).get(OWNER_COOKIE)?.value;
  if (!token) redirect("/login");
  const res = await fetch(`${API_URL}${path}`, {
    method: "POST",
    // The browser is passed on because a new PIN starts a new sign-in, which is listed by device.
    headers: { "user-agent": (await headers()).get("user-agent") ?? "", authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (res.status === 401) redirect("/login?expired=1");
  const data = (await res.json().catch(() => ({}))) as T & { message?: string };
  const lang = asLang((await cookies()).get(LANG_COOKIE)?.value);
  return { ok: res.ok, status: res.status, message: data.message && localize(data.message, lang), data };
}

/** Passes a file from the owner API to the browser. The API checks the role and the business. */
export async function ownerFile(path: string, body?: unknown): Promise<Response> {
  const token = (await cookies()).get(OWNER_COOKIE)?.value;
  if (!token) return new Response("Sign in again, then download the file.", { status: 401 });
  const result = await fetch(`${API_URL}${path}`, {
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, cache: "no-store", ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
  }).catch(() => null);
  const why = body && result && !result.ok ? ((await result.json().catch(() => ({}))) as { message?: string }).message : undefined;
  if (why) return new Response(why, { status: result!.status });
  if (!result?.ok) return new Response("This file is not available.", { status: result?.status ?? 502 });
  return new Response(result.body, {
    headers: {
      "Content-Type": result.headers.get("content-type") ?? "application/octet-stream",
      "Content-Disposition": result.headers.get("content-disposition") ?? "attachment",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
