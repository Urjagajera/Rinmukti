import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Bricolage_Grotesque, Mukta } from "next/font/google";
import "./globals.css";

// Downloaded once at build time and served by this app: no request to Google from the browser.
const display = Bricolage_Grotesque({ subsets: ["latin", "latin-ext"], variable: "--font-display" });
const body = Mukta({ weight: ["400", "500", "600", "700"], subsets: ["latin", "latin-ext", "devanagari"], variable: "--font-body" });

export const metadata: Metadata = {
  title: "Rinmukti",
  description: "Smart collections for small businesses: know who will pay late, remind them, get paid by UPI",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Light unless the person chose dark with the theme toggle (the operating-system setting is not followed).
  const theme = (await cookies()).get("rmk_theme")?.value === "dark" ? "dark" : "light";
  return (
    <html lang="en" data-theme={theme} className={`${display.variable} ${body.variable}`}>
      <body>{children}</body>
    </html>
  );
}
