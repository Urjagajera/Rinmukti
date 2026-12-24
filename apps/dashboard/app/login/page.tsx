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
    <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 16 }}>
      <form data-api-origin={URL.parse(API_URL)?.origin} action={signIn} className="card" style={{ width: "100%", maxWidth: 360, display: "grid", gap: 12 }}>
        <div>
          <h1 style={{ fontSize: "inherit" }}>
            <Logo />
          </h1>
          <p style={{ margin: "10px 0 0", color: "var(--text-2)" }}>See what is late, what is coming, and who to call today.</p>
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
    </main>
  );
}
