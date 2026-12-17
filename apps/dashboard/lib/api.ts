import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

/** Rinmukti API base URL (the same server the agent app uses). */
export const API_URL = (process.env.RINMUKTI_API_URL ?? "http://localhost:8787").replace(/\/$/, "");
export const SESSION_COOKIE = "rmk_manager";

export class ApiForbidden extends Error {}

/** Server-side GET against the manager API with the signed-in manager's token. */
export async function managerGet<T>(path: string): Promise<T> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) redirect("/lender/login");
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { headers: { authorization: `Bearer ${token}` }, cache: "no-store" });
  } catch {
    throw new Error(`The Rinmukti API at ${API_URL} is not reachable. Start it with: npm run api`);
  }
  if (res.status === 401) redirect("/lender/login?expired=1");
  if (res.status === 403) throw new ApiForbidden("Your role cannot open this view.");
  if (!res.ok) throw new Error(`API error ${res.status}`);
  return (await res.json()) as T;
}

export async function managerPost(path: string, body: unknown): Promise<{ ok: boolean; status: number; message?: string }> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) redirect("/lender/login");
  const res = await fetch(`${API_URL}${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  const data = (await res.json().catch(() => ({}))) as { message?: string };
  return { ok: res.ok, status: res.status, message: data.message };
}
