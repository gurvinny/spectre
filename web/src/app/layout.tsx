/**
 * Root layout: loads the type system (Space Grotesk titles, Inter Tight UI,
 * IBM Plex Mono data), applies the saved theme before paint, mounts the gate.
 * Author: gurvinny
 */
import type { Metadata } from "next";
import { Space_Grotesk, Inter_Tight, IBM_Plex_Mono } from "next/font/google";
import "./globals.css";
import { AuthGate } from "@/components/AuthGate";
import { ThemeProvider, themeBootstrap } from "@/components/ThemeProvider";

const spaceGrotesk = Space_Grotesk({
  weight: ["500", "600", "700"],
  subsets: ["latin"],
  variable: "--font-space-grotesk",
});
const interTight = Inter_Tight({
  weight: ["300", "400", "500", "600"],
  subsets: ["latin"],
  variable: "--font-inter-tight",
});
const plexMono = IBM_Plex_Mono({
  weight: ["400", "500", "600"],
  subsets: ["latin"],
  variable: "--font-plex-mono",
});

export const metadata: Metadata = {
  title: "SPECTRE — WiFi Threat Sensor",
  description:
    "Signal Processing & Electromagnetic Threat Reconnaissance Engine",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${spaceGrotesk.variable} ${interTight.variable} ${plexMono.variable}`}
    >
      <head>
        {/* Apply the saved theme before first paint so there is no flash. */}
        <script dangerouslySetInnerHTML={{ __html: themeBootstrap }} />
      </head>
      <body>
        <ThemeProvider>
          <AuthGate>{children}</AuthGate>
        </ThemeProvider>
      </body>
    </html>
  );
}
