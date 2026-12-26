import { ownerFile } from "@/lib/ownerApi";

/** A POST, because every download makes a new key and ends the old one. */
export async function POST(request: Request) {
  const company = String((await request.formData()).get("company") ?? "").trim();
  const file = await ownerFile("/api/owner/books/tally", { company });
  return file.ok ? file : new Response(null, { status: 303, headers: { Location: file.status === 401 ? "/login?expired=1" : `/settings/books?error=${encodeURIComponent(await file.text())}` } });
}
