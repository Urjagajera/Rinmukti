import type { Metadata } from "next";
import { cookies } from "next/headers";
import "./globals.css";

export const metadata: Metadata = {
  title: "Rinmukti",
  description: "Smart collections for small businesses: know who will pay late, remind them, get paid by UPI",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Light unless the person chose dark with the theme toggle (the operating-system setting is not followed).
  const theme = (await cookies()).get("rmk_theme")?.value === "dark" ? "dark" : "light";
  return (
    <html lang="en" data-theme={theme}>
      <body>{children}</body>
    </html>
  );
}
