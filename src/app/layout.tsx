import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Pricey 2.0",
  description: "Open your camera and watch the prices show up",
  robots: { index: false, follow: false },
};

/** "cover" lets the camera reach the edges of an iPhone. The pages keep away from them with env(safe-area-inset-*). */
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
