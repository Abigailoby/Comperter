import type { Metadata } from "next";
import { Inter, Outfit } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
});

const outfit = Outfit({
  subsets: ["latin"],
  variable: "--font-outfit",
});

export const metadata: Metadata = {
  title: "Comperter Pro - Konverter Gambar & PDF ke JPEG Tajam + Kompresor",
  description:
    "Aplikasi web Next.js untuk mengonversi gambar (JPG, PNG, WEBP, BMP, PDF) ke JPEG berkualitas tinggi & tajam tanpa buram, serta kompres ukuran file hingga 90% secara privat di browser.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id" className={`${inter.variable} ${outfit.variable} scroll-smooth`} suppressHydrationWarning>
      <body className="bg-slate-50 text-slate-800 dark:bg-slate-950 dark:text-slate-100 min-h-screen flex flex-col font-sans transition-colors duration-200 antialiased">
        {children}
      </body>
    </html>
  );
}
