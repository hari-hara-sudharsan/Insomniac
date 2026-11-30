import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import localFont from "next/font/local";
import "./globals.css";
import { Providers } from "./providers";

const sans = Inter({ variable: "--font-sans", subsets: ["latin"], weight: ["400", "500", "600", "700"] });
const mono = JetBrains_Mono({ variable: "--font-mono", subsets: ["latin"], weight: ["400", "500"] });
/*
 * Zine faces (SIL OFL, latin subset), self-hosted from ./fonts: a poster display, a typewriter for case-file labels,
 * a hand for annotations. Kept local because Google serves Caveat from an extension-less URL that breaks
 * next/font/google on CI.
 */
const display = localFont({ variable: "--font-display", src: "./fonts/anton-latin.woff2", weight: "400", display: "swap" });
const type = localFont({ variable: "--font-type", src: "./fonts/special-elite-latin.woff2", weight: "400", display: "swap" });
const hand = localFont({ variable: "--font-hand", src: "./fonts/caveat-latin-variable.woff2", weight: "400 700", display: "swap" });

export const metadata: Metadata = {
  title: "Insomniac: stops that never sleep",
  description: "Keeperless, ~1-second stop-loss and LP range protection for Uniswap v4, powered by Reactive Omni.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className={`${sans.variable} ${mono.variable} ${display.variable} ${type.variable} ${hand.variable} antialiased`}>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
