import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Noto_Sans_Bengali, Noto_Sans_Devanagari, Noto_Sans_Sinhala, Noto_Sans_Thaana } from "next/font/google";
import { notFound } from "next/navigation";
import { LOCALES, RTL_LOCALES, isLocale, type Locale } from "@/i18n/config";
import { getDictionary } from "@/i18n";
import "../globals.css";

const geist = Geist({ subsets: ["latin"], variable: "--font-geist" });
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono", preload: false });
const thaana = Noto_Sans_Thaana({ subsets: ["thaana"], variable: "--font-script", preload: false });
const bengali = Noto_Sans_Bengali({ subsets: ["bengali"], variable: "--font-script", preload: false });
const devanagari = Noto_Sans_Devanagari({ subsets: ["devanagari"], variable: "--font-script", preload: false });
const sinhala = Noto_Sans_Sinhala({ subsets: ["sinhala"], variable: "--font-script", preload: false });

const SCRIPT_FONT: Partial<Record<Locale, string>> = {
  dv: thaana.variable,
  bn: bengali.variable,
  hi: devanagari.variable,
  ne: devanagari.variable,
  si: sinhala.variable,
};

const OG_LOCALE: Record<Locale, string> = { en: "en_US", dv: "dv_MV", bn: "bn_BD", hi: "hi_IN", si: "si_LK", ne: "ne_NP" };

export function generateStaticParams() {
  return LOCALES.map((lang) => ({ lang }));
}

export async function generateMetadata({ params }: LayoutProps<"/[lang]">): Promise<Metadata> {
  const { lang } = await params;
  if (!isLocale(lang)) return {};
  const t = getDictionary(lang);
  return {
    metadataBase: new URL("https://thoofaan.com"),
    title: t.meta.title,
    description: t.meta.description,
    keywords: t.meta.keywords,
    applicationName: "Thoofaan",
    category: "weather",
    alternates: {
      canonical: lang === "en" ? "/" : `/${lang}`,
      languages: { ...Object.fromEntries(LOCALES.map((l) => [l, l === "en" ? "/" : `/${l}`])), "x-default": "/" },
    },
    icons: {
      icon: [
        { url: "/brand/icon-32.png", sizes: "32x32", type: "image/png" },
        { url: "/brand/icon-16.png", sizes: "16x16", type: "image/png" },
        { url: "/brand/icon-192.png", sizes: "192x192", type: "image/png" },
      ],
      apple: "/apple-touch-icon.png",
    },
    manifest: "/manifest.webmanifest",
    openGraph: {
      title: t.meta.title,
      description: t.meta.description,
      siteName: "Thoofaan",
      type: "website",
      locale: OG_LOCALE[lang],
      alternateLocale: LOCALES.filter((l) => l !== lang).map((l) => OG_LOCALE[l]),
      images: [{ url: "/og.png", width: 1200, height: 630, alt: t.meta.title }],
    },
    twitter: { card: "summary_large_image", title: t.meta.title, description: t.meta.description, images: ["/og.png"] },
  };
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f3f4f6" },
    { media: "(prefers-color-scheme: dark)", color: "#0c0e11" },
  ],
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children, params }: LayoutProps<"/[lang]">) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  const dir = RTL_LOCALES.includes(lang) ? "rtl" : "ltr";
  const fonts = [geist.variable, geistMono.variable, SCRIPT_FONT[lang] ?? ""].join(" ");

  return (
    <html lang={lang} dir={dir} className={fonts}>
      <body className="min-h-dvh overflow-x-clip">{children}</body>
    </html>
  );
}
