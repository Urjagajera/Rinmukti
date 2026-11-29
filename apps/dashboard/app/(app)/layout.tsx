import { Suspense } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { NavLinks } from "@/components/NavLinks";
import { managerGet, SESSION_COOKIE } from "@/lib/api";
import { ROLE_LABEL, type Manager } from "@/lib/types";

async function signOut() {
  "use server";
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await managerGet<Manager>("/api/manager/me");
  const links =
    me.role === "EXECUTIVE"
      ? [{ href: "/", label: "Overview" }]
      : [
          { href: "/", label: "Overview" },
          { href: "/queue", label: "Work queue" },
          { href: "/reviews", label: "Visit reviews" },
          { href: "/audit", label: "Audit trail" },
        ];
  return (
    <div className="shell">
      <nav className="nav" aria-label="Main">
        <div className="brand">
          Rinmukti<small>Collections oversight</small>
        </div>
        <Suspense>
          <NavLinks links={links} />
        </Suspense>
        <div className="who">
          <div style={{ color: "var(--text)", fontWeight: 600 }}>{me.fullName}</div>
          <div>
            {ROLE_LABEL[me.role]}
            {me.branchCode ? ` · ${me.branchCode}` : ""}
          </div>
          <form action={signOut} style={{ marginTop: 8 }}>
            <button className="ghost" type="submit" style={{ padding: "4px 10px" }}>
              Sign out
            </button>
          </form>
        </div>
      </nav>
      <main className="main">{children}</main>
    </div>
  );
}
