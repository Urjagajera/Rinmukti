import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { Hanken_Grotesk, JetBrains_Mono, Newsreader, Noto_Sans_Devanagari, Noto_Sans_Gujarati, Rasa } from "next/font/google";
import { getLabels } from "@/lib/lang";
import "./globals.css";
import "./system.css";
import "./motion.css";

// Downloaded once at build time and served by this app: no request to Google from the browser.
const display = Newsreader({ weight: "400", subsets: ["latin", "latin-ext"], variable: "--font-display" });
const body = Hanken_Grotesk({ subsets: ["latin", "latin-ext"], variable: "--font-body" });
// Only the numbers in the water use this one.
const mono = JetBrains_Mono({ weight: "500", subsets: ["latin"], variable: "--font-mono", preload: false });
// Set on <html> only for their own language, so an English page never downloads them.
const hindi = Noto_Sans_Devanagari({ subsets: ["devanagari"], variable: "--font-indic", preload: false });
const gujarati = Noto_Sans_Gujarati({ subsets: ["gujarati"], variable: "--font-indic", preload: false });
const gujaratiDisplay = Rasa({ weight: "400", subsets: ["gujarati"], variable: "--font-indic-display", preload: false });
const INDIC = { en: "", hi: hindi.variable, gu: `${gujarati.variable} ${gujaratiDisplay.variable}` };

export const metadata: Metadata = {
  title: "Rinmukti",
  description: "Smart collections for small businesses: know who will pay late, remind them, get paid by UPI",
};

export const viewport: Viewport = { themeColor: "#123cc8" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Light unless the person chose dark with the theme toggle (the operating-system setting is not followed).
  const theme = (await cookies()).get("rmk_theme")?.value === "dark" ? "dark" : "light";
  const { lang } = await getLabels();
  return (
    <html lang={lang} data-theme={theme} className={`${display.variable} ${body.variable} ${mono.variable} ${INDIC[lang]}`}>
      <body>{children}</body>
    </html>
  );
}
