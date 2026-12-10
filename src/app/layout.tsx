import type { Metadata } from "next";
import { Be_Vietnam_Pro } from "next/font/google";
import { NavigationProgress } from "@/components/navigation-progress";
import "./globals.css";

const beVietnam = Be_Vietnam_Pro({
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-manrope",
  display: "swap",
});

export const metadata: Metadata = {
  title: "WeWIN Admin Panel",
  description: "Unified admin hub for WeWIN learning products",
  icons: {
    icon: [{ url: "/wewin-logo.png", type: "image/png" }],
    shortcut: "/favicon.ico",
  },
  other: {
    "zalo-platform-site-verification":
      "Gl-WSC7GC70Lrg57t_LsI2VB-HBBlInAC34r",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="vi">
      <body className={`${beVietnam.variable} antialiased`}>
        <NavigationProgress />
        {children}
      </body>
    </html>
  );
}
