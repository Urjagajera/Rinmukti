import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { LanguagePicker } from "@/components/LanguagePicker";
import { Navigation } from "@/components/NavLinks";
import { getLabels } from "@/lib/lang";
import { OWNER_COOKIE, ownerGet } from "@/lib/ownerApi";
import type { Owner, OwnerOverview } from "@/lib/ownerTypes";

async function signOut() {
  "use server";
  (await cookies()).delete(OWNER_COOKIE);
  redirect("/login");
}

export default async function OwnerLayout({ children }: { children: React.ReactNode }) {
  const [me, notices, o] = await Promise.all([ownerGet<Owner>("/api/owner/me"), ownerGet<{ unread: number }>("/api/owner/notices"), ownerGet<OwnerOverview>("/api/owner/overview")]);
  const { lang, t } = await getLabels();
  const theme = (await cookies()).get("rmk_theme")?.value === "dark" ? "dark" : "light";
  return <div className="workspace">
    <Navigation company={me.legalName} owner={me.ownerName || me.code} code={me.code}
      theme={theme} calls={o.openTasks} disputes={o.openDisputes} unread={notices.unread} lang={lang}>
      <LanguagePicker/>
      <form action={signOut}><button className="ghost" type="submit">{t("Sign out")}</button></form>
    </Navigation>
    <main className="main" id="content">{children}</main>
  </div>;
}
