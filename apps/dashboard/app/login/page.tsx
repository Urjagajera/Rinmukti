import Link from "next/link";
import { SignInShell } from "@/components/SignInShell";
import { redirect } from "next/navigation";
import { API_URL } from "@/lib/api";
import { getLabels } from "@/lib/lang";
import { afterSignIn, browser, startSession } from "@/lib/session";

async function signIn(formData: FormData) {
  "use server";
  const code = String(formData.get("code") ?? "").trim();
  const pin = String(formData.get("pin") ?? "");
  const phone = String(formData.get("phone") ?? "").trim();
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api/owner/login`, {
      method: "POST",
      headers: { ...(await browser()), "content-type": "application/json" },
      body: JSON.stringify({ code, pin, ...(phone ? { phone } : {}) }),
      cache: "no-store",
    });
  } catch {
    redirect("/login?error=unreachable");
  }
  if (res.status === 429) redirect("/login?error=wait");
  if (res.status >= 500) redirect("/login?error=unreachable");
  if (!res.ok) redirect("/login?error=invalid");
  const { token } = (await res.json()) as { token: string };
  await startSession(token);
  redirect(await afterSignIn());
}

export default async function OwnerLoginPage({ searchParams }: { searchParams: Promise<{ error?: string; expired?: string }> }) {
  const { error, expired } = await searchParams;
  const { t } = await getLabels();
  const open = await fetch(`${API_URL}/api/owner/register`, { cache: "no-store" })
    .then(async (r) => r.ok && ((await r.json()) as { open: boolean }).open).catch(() => false);
  return (
    <SignInShell>
      <form data-api-origin={URL.parse(API_URL)?.origin} action={signIn}>
        <div><h2>{t("Welcome back")}</h2>
          <p className="sub">{t("Sign in to your business account.")}</p>
        </div>
        {error === "invalid" && <div role="alert" className="banner critical">{t("The sign-in details are wrong.")}</div>}
        {error === "wait" && <div role="alert" className="banner critical">{t("Too many wrong PINs. Wait 10 minutes, then try again.")}</div>}
        {error === "unreachable" && <div role="alert" className="banner critical">{t("Rinmukti is not reachable right now. Try again in a minute.")}</div>}
        {expired && <div className="banner warning">{t("Your session ended. Please sign in again.")}</div>}
        <label>
          {t("Business code")}
          <input name="code" required autoComplete="username" style={{ width: "100%", marginTop: 4, textTransform: "uppercase" }} />
        </label>
        <label>
          {t("Your mobile number, if you joined a team")}
          <input name="phone" type="tel" maxLength={20} autoComplete="tel-national" style={{ width: "100%", marginTop: 4 }} />
        </label>
        <label>
          PIN
          <input name="pin" type="password" inputMode="numeric" required autoComplete="current-password" style={{ width: "100%", marginTop: 4 }} />
        </label>
        <button type="submit">{t("Sign in")}</button>
        <p className="signin-links"><Link href="/recover">{t("Forgot your PIN?")}</Link><Link href="/welcome">{t("See how it works")}</Link><Link href="/join">{t("Join with an invite")}</Link>{open && <Link href="/register">{t("Register a business")}</Link>}</p>
      </form>
    </SignInShell>
  );
}
