"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

export function NavLinks({ links }: { links: Array<{ href: string; label: string }> }) {
  const path = usePathname();
  const branch = useSearchParams().get("branch");
  const keep = branch ? `?branch=${encodeURIComponent(branch)}` : "";
  return (
    <>
      {links.map((l) => (
        <Link key={l.href} href={`${l.href}${keep}`} aria-current={path === l.href ? "page" : undefined}>
          {l.label}
        </Link>
      ))}
    </>
  );
}

export function BranchFilter({ branches, fixed }: { branches: Array<{ code: string; city: string }>; fixed: string | null }) {
  const path = usePathname();
  const current = useSearchParams().get("branch") ?? "";
  if (fixed) return <span className="pill">Branch {fixed}</span>;
  return (
    <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
      Branch
      <select
        value={current}
        onChange={(e) => {
          const v = e.target.value;
          window.location.assign(v ? `${path}?branch=${encodeURIComponent(v)}` : path);
        }}
      >
        <option value="">All branches</option>
        {branches.map((b) => (
          <option key={b.code} value={b.code}>
            {b.code} · {b.city}
          </option>
        ))}
      </select>
    </label>
  );
}
