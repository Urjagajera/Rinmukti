import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Rinmukti Collections",
  description: "Collections oversight for managers and executives",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
