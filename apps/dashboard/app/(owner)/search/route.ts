import { ownerGet } from "@/lib/ownerApi";
import type { OwnerSearch } from "@/lib/ownerTypes";

/** Record search for the finder. The API limits results to the signed-in business. */
export async function GET(request: Request) {
  const q = (new URL(request.url).searchParams.get("q") ?? "").slice(0, 80);
  return Response.json(await ownerGet<OwnerSearch>(`/api/owner/search?q=${encodeURIComponent(q)}`), {
    headers: { "Cache-Control": "private, no-store" },
  });
}
