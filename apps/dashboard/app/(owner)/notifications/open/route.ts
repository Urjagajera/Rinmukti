import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AGENDA } from "@/components/agenda";
import { mayI } from "@/lib/me";
import { OWNER_COOKIE, ownerGet } from "@/lib/ownerApi";
import { AFTER_COOKIE } from "@/lib/session";
import type { AgendaItem } from "../../../../../../packages/db/src/agenda";

/** Where a phone alert leads. Who is asking is checked again, and one new matter opens its own page. */
export async function GET() {
  const jar = await cookies();
  if (!jar.has(OWNER_COOKIE)) {
    jar.set(AFTER_COOKIE, "1", { httpOnly: true, sameSite: "lax", path: "/", maxAge: 600 });
    redirect("/login?expired=1");
  }
  const { items } = await ownerGet<{ items: AgendaItem[] }>("/api/owner/notices/latest");
  const one = items.length === 1 ? items[0] : undefined;
  redirect(one ? AGENDA[one.kind].href(one, await mayI("collect")) : "/notifications");
}
