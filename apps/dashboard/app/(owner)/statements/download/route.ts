import { ownerFile } from "@/lib/ownerApi";

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const [buyer, as] = [q.get("buyer"), q.get("as")];
  if ((as !== "pdf" && as !== "csv") || (as === "pdf" && !buyer)) return new Response("Unavailable", { status: 404 });
  const period = new URLSearchParams({ from: q.get("from") ?? "", to: q.get("to") ?? "" });
  return ownerFile(buyer ? `/api/owner/buyers/${encodeURIComponent(buyer)}/statement/${as}?${period}` : `/api/owner/statements/csv?${period}`);
}
