import type { Metadata } from "next";
import { Inter, Space_Grotesk } from "next/font/google";
import "./globals.css";
import { ThemeProvider } from "@/components/theme-provider";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { SITE_URL } from "@/lib/site";

const inter = Inter({ subsets: ["latin"], variable: "--font-sans" });
const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  variable: "--font-display",
});

const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "ZimonZa Photo & Video Tools — Resize, Compress, Convert & Edit Photos and Videos",
    template: "%s — ZimonZa Photo & Video Tools",
  },
  description:
    "Free online photo and video tools. Resize, crop, convert and compress images; compress, trim, merge, resize and convert videos. 100% private — everything is processed in your browser, nothing is uploaded.",
  keywords: [
    "image resizer",
    "photo resizer",
    "image converter",
    "heic to jpg",
    "compress image",
    "crop image",
    "resize image online",
    "video editor",
    "compress video",
    "trim video",
    "merge videos",
    "video converter",
    "mov to mp4",
    "video to gif",
  ],
  icons: {
    icon: `${BASE_PATH}/icon.svg`,
  },
  openGraph: {
    type: "website",
    siteName: "ZimonZa Photo & Video Tools",
    title: "ZimonZa Photo & Video Tools",
    description:
      "Resize, crop, convert and compress photos, and edit videos, in your browser. Private and free.",
  },
  // Card type only: Next fills each page's twitter:title/description from its own openGraph. A title
  // or description here would replace every page's with the site's.
  twitter: { card: "summary" },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className={`${inter.variable} ${spaceGrotesk.variable} font-sans`}>
        <ThemeProvider
          attribute="class"
          defaultTheme="dark"
          enableSystem={false}
          disableTransitionOnChange
        >
          <div data-site-shell className="flex min-h-screen flex-col">
            <SiteHeader />
            <main className="flex-1">{children}</main>
            <SiteFooter />
          </div>
        </ThemeProvider>
      </body>
    </html>
  );
}
