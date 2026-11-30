import type { Metadata } from "next";
import { Anton, Caveat, Inter, JetBrains_Mono, Special_Elite } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";

const sans = Inter({ variable: "--font-sans", subsets: ["latin"], weight: ["400", "500", "600", "700"] });
const mono = JetBrains_Mono({ variable: "--font-mono", subsets: ["latin"], weight: ["400", "500"] });
/* Zine faces: a poster display, a typewriter for case-file labels, a hand for annotations. */
const display = Anton({ variable: "--font-display", subsets: ["latin"], weight: "400" });
const type = Special_Elite({ variable: "--font-type", subsets: ["latin"], weight: "400" });
const hand = Caveat({ variable: "--font-hand", subsets: ["latin"], weight: ["500", "700"] });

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
