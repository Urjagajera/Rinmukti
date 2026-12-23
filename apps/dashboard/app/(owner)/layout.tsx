import { Suspense } from "react";
import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Logo } from "@/components/Logo";
import { MoreMenu } from "@/components/MoreMenu";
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
  const main = [
    { href: "/", label: "Today" },
    { href: "/receivables", label: "Bills" },
    { href: "/cash", label: "Cash" },
    { href: "/buyers", label: "Buyers" },
    { href: "/tasks", label: "Calls", count: o.openTasks },
  ];
  const more = [
    { href: "/briefing", label: "Daily briefing" },
    { href: "/ask", label: "Ask Rinmukti" },
    { href: "/credit", label: "Buyer credit" },
    { href: "/disputes", label: "Disputes & delivery", count: o.openDisputes },
    { href: "/recovery", label: "Recovery assistant" },
    { href: "/whatsapp", label: "WhatsApp agent" },
    { href: "/voice", label: "Voice agent" },
    { href: "/installments", label: "Installments" },
    { href: "/upload", label: "Upload bills" },
    { href: "/activity", label: "Payments and reminders" },
    { href: "/cash-cycle", label: "Cash cycle" },
    { href: "/settings", label: "Settings" },
  ];
  return (
    <>
      <header className="top">
        <Link href="/" className="home">
          <Logo />
        </Link>
        <nav aria-label="Main">
          <Suspense>
            <NavLinks links={main} />
          </Suspense>
          <MoreMenu>
            <Suspense>
              <NavLinks links={more} />
            </Suspense>
            <div className="who">
              <strong>{me.legalName}</strong>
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
          </MoreMenu>
        </nav>
      </header>
      <main className="main">{children}</main>
    </>
  );
}
