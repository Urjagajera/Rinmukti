import { ownerFile } from "@/lib/ownerApi";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return /^\d+$/.test(id) ? ownerFile(`/api/owner/payment-proofs/${id}/file`) : new Response("Unavailable", { status: 404 });
}
