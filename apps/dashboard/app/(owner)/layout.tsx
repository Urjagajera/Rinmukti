import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { LabelsProvider } from "@/components/LabelsProvider";
import { LanguagePicker } from "@/components/LanguagePicker";
import { Navigation } from "@/components/NavLinks";
import { Phone } from "@/components/Phone";
import { ist } from "@/lib/format";
import { getLabels } from "@/lib/lang";
import { ownerGet } from "@/lib/ownerApi";
import { endSession } from "@/lib/session";
import { getMe } from "@/lib/me";
import { ROLES, type Permission } from "../../../../packages/core/src/roles";

const NEEDS: Record<string, Permission> = {
  "/briefing": "cashRead", "/cash": "cashRead", "/credit": "creditRead", "/settings": "rulesRead", "/settings/books": "bills", "/upload": "bills", "/voice": "collect", "/whatsapp": "collect", "/team": "team", "/history": "team",
};

async function signOut() {
  "use server";
  await endSession();
  redirect("/login");
}

export default async function OwnerLayout({ children }: { children: React.ReactNode }) {
  const [me, menu] = await Promise.all([getMe(), ownerGet<{ calls: number; disputes: number; unread: number; buyerChanges: number }>("/api/owner/menu")]);
  const { lang, t, say } = await getLabels();
  const theme = (await cookies()).get("rmk_theme")?.value === "dark" ? "dark" : "light";
  return <LabelsProvider lang={lang}><div className="workspace">
    <Navigation company={me.legalName} owner={me.memberName || me.code} code={`${me.code} · ${ROLES[me.role].label}`}
      theme={theme} {...menu} lang={lang}
      hidden={Object.keys(NEEDS).filter((href) => !me.may.includes(NEEDS[href]!))}>
      <LanguagePicker/>
      <Link className="button ghost" href="/account">{t("Account and devices")}</Link>
      <Link className="button ghost" href="/?tour=1">{t("Show the tour")}</Link>
      <form action={signOut}><button className="ghost" type="submit">{t("Sign out")}</button></form>
    </Navigation>
    <main className="main" id="content"><Phone now={say(`${ist(new Date().toISOString())} IST`)}/>{children}</main>
  </div></LabelsProvider>;
}
