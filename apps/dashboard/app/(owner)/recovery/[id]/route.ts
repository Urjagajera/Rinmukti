import { cookies } from "next/headers";
import { API_URL } from "@/lib/api";
import { OWNER_COOKIE } from "@/lib/ownerApi";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const token = (await cookies()).get(OWNER_COOKIE)?.value;
  if (!token || !/^\d+$/.test(id)) return new Response("Unavailable", { status: 404 });
  const result = await fetch(`${API_URL}/api/owner/recovery/${id}/pdf`, {
    headers: { authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (!result.ok) return new Response("Recovery file unavailable", { status: result.status });
  return new Response(result.body, {
    headers: {
      "Content-Type": result.headers.get("content-type") ?? "application/octet-stream",
      "Content-Disposition": result.headers.get("content-disposition") ?? "attachment",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
