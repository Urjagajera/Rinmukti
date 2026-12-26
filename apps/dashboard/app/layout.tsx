import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { Bricolage_Grotesque, DM_Sans } from "next/font/google";
import { getLabels } from "@/lib/lang";
import "./globals.css";
import "./system.css";

// Downloaded once at build time and served by this app: no request to Google from the browser.
const display = Bricolage_Grotesque({ subsets: ["latin", "latin-ext"], variable: "--font-display" });
const body = DM_Sans({ weight: ["400", "500", "600", "700"], subsets: ["latin"], variable: "--font-body" });

export const metadata: Metadata = {
  title: "Rinmukti",
  description: "Smart collections for small businesses: know who will pay late, remind them, get paid by UPI",
};

export const viewport: Viewport = { themeColor: "#00796b" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Light unless the person chose dark with the theme toggle (the operating-system setting is not followed).
  const theme = (await cookies()).get("rmk_theme")?.value === "dark" ? "dark" : "light";
  return (
    <html lang={(await getLabels()).lang} data-theme={theme} className={`${display.variable} ${body.variable}`}>
      <body>{children}</body>
    </html>
  );
}
