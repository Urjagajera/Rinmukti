import { Suspense } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { NavLinks } from "@/components/NavLinks";
import { ThemeToggle } from "@/components/ThemeToggle";
import { OWNER_COOKIE, ownerGet } from "@/lib/ownerApi";
import type { Owner, OwnerOverview } from "@/lib/ownerTypes";

async function signOut() {
  "use server";
  (await cookies()).delete(OWNER_COOKIE);
  redirect("/login");
}

export default async function OwnerLayout({ children }: { children: React.ReactNode }) {
  const [me, o] = await Promise.all([ownerGet<Owner>("/api/owner/me"), ownerGet<OwnerOverview>("/api/owner/overview")]);
  const theme = (await cookies()).get("rmk_theme")?.value === "dark" ? "dark" : "light";
  const links = [
    { href: "/", label: "Overview" },
    { href: "/receivables", label: "Who owes what" },
    { href: "/cash", label: "Cash ahead" },
    { href: "/cash-cycle", label: "Cash cycle" },
    { href: "/tasks", label: o.openTasks ? `Your tasks (${o.openTasks})` : "Your tasks" },
    { href: "/buyers", label: "Buyers" },
    { href: "/activity", label: "Payments & reminders" },
    { href: "/upload", label: "Upload invoices" },
    { href: "/settings", label: "Settings" },
  ];
  return (
    <div className="shell">
      <nav className="nav" aria-label="Main">
        <div className="brand">
          Rinmukti<small>Get paid on time</small>
        </div>
        <Suspense>
          <NavLinks links={links} />
        </Suspense>
        <div className="who">
          <div style={{ color: "var(--text)", fontWeight: 600 }}>{me.legalName}</div>
          <div>
            {me.ownerName ? `${me.ownerName} · ` : ""}
            {me.code}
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
