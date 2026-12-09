import type { MetadataRoute } from "next";
import { LOCALES } from "@/i18n/config";

const SITE = "https://thoofaan.com";
const pathFor = (locale: string) => (locale === "en" ? SITE : `${SITE}/${locale}`);

export default function sitemap(): MetadataRoute.Sitemap {
  const languages = Object.fromEntries(LOCALES.map((l) => [l, pathFor(l)]));
  return LOCALES.map((locale) => ({
    url: pathFor(locale),
    lastModified: new Date(),
    changeFrequency: "hourly",
    priority: locale === "en" ? 1 : 0.8,
    alternates: { languages },
  }));
}
