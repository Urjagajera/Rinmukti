import Link from "next/link";
import { RegisterForm } from "@/components/AccountForms";
import { SignInShell } from "@/components/SignInShell";
import { API_URL } from "@/lib/api";
import { getLabels } from "@/lib/lang";

export default async function RegisterPage() {
  const { lang, t } = await getLabels();
  const open = await fetch(`${API_URL}/api/owner/register`, { cache: "no-store" })
    .then(async (r) => r.ok && ((await r.json()) as { open: boolean }).open).catch(() => false);
  return <SignInShell>
    {open ? <RegisterForm lang={lang}/> : <div className="account-form">
      <h2>{t("Register a business")}</h2>
      <p>{t("New registrations are closed on this server.")}</p>
      <p className="signin-links"><Link href="/login">{t("Back to sign in")}</Link></p>
    </div>}
  </SignInShell>;
}
