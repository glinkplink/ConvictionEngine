import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Conviction Engine V4",
  description: "A human-readable home for deterministic market regime, portfolio decisions, evidence quality, and capital policy.",
  openGraph: {
    title: "Conviction Engine V4",
    description: "Actionable portfolio answers first, with evidence and research available on demand.",
    images: [{ url: "/og.png", width: 1734, height: 907, alt: "Conviction Engine V4 — human-readable portfolio dashboard" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Conviction Engine V4",
    description: "Actionable portfolio answers first, with evidence and research available on demand.",
    images: ["/og.png"],
  },
  icons: { icon: "/favicon.svg", shortcut: "/favicon.svg" },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className={`${geistSans.variable} ${geistMono.variable}`}>{children}</body>
    </html>
  );
}
