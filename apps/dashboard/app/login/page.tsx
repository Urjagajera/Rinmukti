import { Logo } from "@/components/Logo";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { API_URL } from "@/lib/api";
import { OWNER_COOKIE } from "@/lib/ownerApi";

async function signIn(formData: FormData) {
  "use server";
  const code = String(formData.get("code") ?? "").trim();
  const pin = String(formData.get("pin") ?? "");
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api/owner/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, pin }),
      cache: "no-store",
    });
  } catch {
    redirect("/login?error=unreachable");
  }
  if (res.status === 429) redirect("/login?error=wait");
  if (res.status >= 500) redirect("/login?error=unreachable");
  if (!res.ok) redirect("/login?error=invalid");
  const { token } = (await res.json()) as { token: string };
  (await cookies()).set(OWNER_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 12 * 60 * 60,
  });
  redirect("/");
}

export default async function OwnerLoginPage({ searchParams }: { searchParams: Promise<{ error?: string; expired?: string }> }) {
  const { error, expired } = await searchParams;
  return (
    <main className="login">
      <section className="welcome">
        <Logo/>
        <div><h1>Stay ahead of<br/>every payment.</h1>
        <p>See what’s overdue, plan your cash flow and know who to call today.</p></div>
        <div className="login-art" aria-hidden>{[16,25,21,34,28,40,53,41,54,70,57,77,95].map((n,i)=><i key={i} style={{height:n+"%"}}/>)}</div>
      </section>
      <div className="signin">
      <form data-api-origin={URL.parse(API_URL)?.origin} action={signIn}>
        <div><h2>Welcome back</h2>
          <p className="sub">Sign in to your business account.</p>
        </div>
        {error === "invalid" && <div className="banner critical">Business code or PIN is wrong.</div>}
        {error === "wait" && <div className="banner critical">Too many wrong PINs. Wait 10 minutes, then try again.</div>}
        {error === "unreachable" && <div className="banner critical">The Rinmukti API is not reachable at {API_URL}.</div>}
        {expired && <div className="banner warning">Your session ended. Please sign in again.</div>}
        <label>
          Business code
          <input name="code" required autoComplete="username" style={{ width: "100%", marginTop: 4, textTransform: "uppercase" }} />
        </label>
        <label>
          PIN
          <input name="pin" type="password" inputMode="numeric" required autoComplete="current-password" style={{ width: "100%", marginTop: 4 }} />
        </label>
        <button type="submit">Sign in</button>
      </form>
      </div>
    </main>
  );
}
