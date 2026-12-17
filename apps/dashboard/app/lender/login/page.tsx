import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { API_URL, SESSION_COOKIE } from "@/lib/api";

async function signIn(formData: FormData) {
  "use server";
  const employeeCode = String(formData.get("employeeCode") ?? "");
  const pin = String(formData.get("pin") ?? "");
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api/manager/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ employeeCode, pin }),
      cache: "no-store",
    });
  } catch {
    redirect("/lender/login?error=unreachable");
  }
  if (!res.ok) redirect("/lender/login?error=invalid");
  const { token } = (await res.json()) as { token: string };
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 12 * 60 * 60,
  });
  redirect("/lender");
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; expired?: string }> }) {
  const { error, expired } = await searchParams;
  return (
    <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 16 }}>
      <form action={signIn} className="card" style={{ width: "100%", maxWidth: 360, display: "grid", gap: 12 }}>
        <div>
          <h1>Rinmukti</h1>
          <p className="sub">Collections oversight · managers and executives</p>
        </div>
        {error === "invalid" && <div className="banner critical">Employee code or PIN is wrong.</div>}
        {error === "unreachable" && <div className="banner critical">The Rinmukti API is not reachable at {API_URL}.</div>}
        {expired && <div className="banner warning">Your session ended. Please sign in again.</div>}
        <label>
          Employee code
          <input name="employeeCode" required autoComplete="username" style={{ width: "100%", marginTop: 4 }} />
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
