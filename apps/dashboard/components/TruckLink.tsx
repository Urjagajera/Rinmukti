import Link from "next/link";

/** The main call to action. Its truck sets off when you point at it (motion.css). */
export function TruckLink({ href, children }: { href: string; children: React.ReactNode }) {
  return <Link className="button cta" href={href}>{children}<i aria-hidden>
    <svg viewBox="0 0 32 20" fill="currentColor"><path d="M1 3h18v11H1zM20.5 6.5h5.5l4.5 4.5v3h-10z"/><circle cx="7" cy="16" r="3"/><circle cx="25" cy="16" r="3"/></svg>
  </i></Link>;
}
