import type { Metadata } from "next";
import { cookies } from "next/headers";
import "./globals.css";

export const metadata: Metadata = {
  title: "Rinmukti Collections",
  description: "Collections oversight for managers and executives",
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
