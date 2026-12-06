import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";
import { EARLY_TAP_SCRIPT } from "@/lib/early-tap";

// Plus Jakarta Sans carries the "Calm" look — rounder and warmer than Inter,
// which is a large part of what stops the app reading as a generic dashboard.
const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-jakarta",
});

export const metadata: Metadata = {
  title: "Money App",
  description: "Your personal finance hub",
  manifest: "/manifest.json",
  // The picture iOS puts on the home screen when the app is added there.
  icons: {
    icon: [
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: { url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Money App",
  },
  other: {
    "mobile-web-app-capable": "yes",
    "apple-mobile-web-app-capable": "yes",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  interactiveWidget: "resizes-content",
  // The page fills the whole screen, home indicator included, instead of
  // letting iOS letterbox it into the safe area. This is also what makes
  // env(safe-area-inset-*) report real numbers — without it every one of them
  // is 0px, and the ~20 places that pad themselves with one were padding by
  // their fallback alone. Anything pinned to an edge owes itself an inset now.
  viewportFit: "cover",
  // Tints the standalone status bar and Safari's own toolbars. White, because
  // that is what the top bar and the tab bar are — anything else draws a seam
  // across the top of the app.
  themeColor: "#ffffff",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className={`${jakarta.variable} antialiased`}>
        {/* Catches taps on the top bar before React is up (lib/early-tap.ts). */}
        <script dangerouslySetInnerHTML={{ __html: EARLY_TAP_SCRIPT }} />
        {children}
      </body>
    </html>
  );
}
