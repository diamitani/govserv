import Script from "next/script";
import type { Metadata } from "next";
import { Inter, Source_Serif_4 } from "next/font/google";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const sourceSerif = Source_Serif_4({
  variable: "--font-source-serif",
  subsets: ["latin"],
  weight: ["400", "600", "700"],
});

export const metadata: Metadata = {
  title: {
    default: "GovServ — Your portal to government services",
    template: "%s | GovServ",
  },
  description:
    "The largest database of agencies and services in the US. Search benefits, understand eligibility, and track applications — free.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${sourceSerif.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col bg-white text-slate-800">{children}  <Script src="https://www.googletagmanager.com/gtag/js?id=G-LKR3WMCFBF" strategy="afterInteractive" />
        <Script id="ga4" strategy="afterInteractive">{`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','G-LKR3WMCFBF');`}</Script>
      </body>
    </html>
  );
}
