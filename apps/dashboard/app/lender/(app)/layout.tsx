import { Suspense } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { NavLinks } from "@/components/NavLinks";
import { ThemeToggle } from "@/components/ThemeToggle";
import { managerGet, SESSION_COOKIE } from "@/lib/api";
import { ROLE_LABEL, type Manager } from "@/lib/types";

async function signOut() {
  "use server";
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/lender/login");
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await managerGet<Manager>("/api/manager/me");
  const theme = (await cookies()).get("rmk_theme")?.value === "dark" ? "dark" : "light";
  const links =
    me.role === "EXECUTIVE"
      ? [{ href: "/lender", label: "Overview" }]
      : [
          { href: "/lender", label: "Overview" },
          { href: "/lender/queue", label: "Work queue" },
          { href: "/lender/reviews", label: "Visit reviews" },
          { href: "/lender/escalations", label: "Escalations" },
          { href: "/lender/audit", label: "Audit trail" },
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
          <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
            <ThemeToggle initial={theme} />
            <form action={signOut}>
              <button className="ghost" type="submit" style={{ padding: "4px 10px" }}>
                Sign out
              </button>
            </form>
          </div>
        </div>
      </nav>
      <main className="main">{children}</main>
    </div>
  );
}
