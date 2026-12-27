import Link from "next/link";
import { SignInShell } from "@/components/SignInShell";
import { redirect } from "next/navigation";
import { API_URL } from "@/lib/api";
import { getLabels } from "@/lib/lang";
import { SAMPLE_NUMBERS } from "@/lib/sample";
import { afterSignIn, browser, startSession } from "@/lib/session";
import css from "@/components/signin.module.css";
import { PinScene } from "./PinScene";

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
    <SignInShell bare>
      <form data-api-origin={URL.parse(API_URL)?.origin} action={signIn} className={css.login}>
        <main className={css.fields}>
          {error === "invalid" && <div role="alert" className="banner critical">{t("The sign-in details are wrong.")}</div>}
          {error === "wait" && <div role="alert" className="banner critical">{t("Too many wrong PINs. Wait 10 minutes, then try again.")}</div>}
          {error === "unreachable" && <div role="alert" className="banner critical">{t("Rinmukti is not reachable right now. Try again in a minute.")}</div>}
          {expired && <div className="banner warning">{t("Your session ended. Please sign in again.")}</div>}
          <div className={css.hello}><h1>{t("Welcome back")}</h1><p>{t("Your PIN puts the bridge back, one arch at a time.")}</p></div>
          <div>
            <label>{t("Business code")}<input name="code" required autoComplete="username"/></label>
            {/* Open after a wrong try: a missing number is the usual reason in a team. */}
            <details open={error === "invalid"}><summary>{t("I joined as a team member")}</summary>
              <label>{t("Your mobile number")}<input name="phone" type="tel" maxLength={20} autoComplete="tel-national"/></label></details>
          </div>
          <div>
            <div className={css.over}><label htmlFor="pin">PIN</label><Link href="/recover">{t("Forgot your PIN?")}</Link></div>
            {/* A new key after each refusal, so that the field shakes every time. */}
            <div key={error ? Date.now() : "pin"} className={`${css.pin} ${error === "invalid" ? css.wrong : ""}`}><input id="pin" autoFocus={error === "invalid"} name="pin" type="password" inputMode="numeric" required autoComplete="current-password"/><button type="submit">{t("Sign in")}</button></div>
          </div>
          <p className={css.links}><Link href="/welcome">{t("See how it works")}</Link><Link href="/join">{t("Join with an invite")}</Link>{open && <Link href="/register">{t("Register a business")}</Link>}</p>
        </main>
        <PinScene className={css.scene} numbers={SAMPLE_NUMBERS}/>
      </form>
    </SignInShell>
  );
}
