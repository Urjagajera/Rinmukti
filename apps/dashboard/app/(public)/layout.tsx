import Link from "next/link";
import { cookies } from "next/headers";
import { LanguagePicker } from "@/components/LanguagePicker";
import { Logo } from "@/components/Logo";
import { getPublicLabels } from "@/lib/lang";
import { OWNER_COOKIE } from "@/lib/ownerApi";

/** Pages anyone can open. Nothing here reads a business: no sign-in, no owner request. */
export default async function PublicLayout({ children }: { children: React.ReactNode }) {
  const { t } = await getPublicLabels();
  const signedIn = (await cookies()).has(OWNER_COOKIE);
  return <div className="public">
    <a className="skip" href="#content">{t("Skip to content")}</a>
    <header className="public-bar">
      <Link href="/welcome" className="home" aria-label={`Rinmukti, ${t("Introduction")}`}><Logo/></Link>
      <LanguagePicker/>
      <nav><Link href="/help">{t("Help")}</Link>{signedIn ? <Link className="button ghost" href="/">{t("Your business")}</Link> : <Link className="button ghost" href="/login">{t("Sign in")}</Link>}</nav>
    </header>
    <main id="content" tabIndex={-1}>{children}</main>
  </div>;
}
