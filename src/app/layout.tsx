import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { Providers } from "@/components/providers";
import { Toaster } from "@/components/ui/sonner";

// Self-hosted (OFL, see ./fonts/LICENSE.txt) so builds never need to reach
// Google Fonts — required for locked-down CI and customer-cloud builds.
const sans = localFont({
  src: "./fonts/Figtree-Variable.woff2",
  variable: "--font-sans",
  weight: "300 900",
  display: "swap",
});

const mono = localFont({
  src: "./fonts/JetBrainsMono-Variable.woff2",
  variable: "--font-mono",
  weight: "100 800",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "Supstaff",
    template: "%s · Supstaff",
  },
  description:
    "A calm, welcoming workspace for support staff — handovers, medication, night checks and building reports in one place.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en-GB"
      suppressHydrationWarning
      className={`${sans.variable} ${mono.variable} h-full`}
    >
      <body className="min-h-full">
        <Providers>{children}</Providers>
        <Toaster richColors closeButton position="top-center" />
      </body>
    </html>
  );
}
