export const LOCALES = ["en", "dv", "bn", "hi", "si", "ne"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";

export const LOCALE_LABELS: Record<Locale, string> = {
  en: "English",
  dv: "ދިވެހި",
  bn: "বাংলা",
  hi: "हिन्दी",
  si: "සිංහල",
  ne: "नेपाली",
};

export const RTL_LOCALES: Locale[] = ["dv"];

export function isLocale(value: string): value is Locale {
  return (LOCALES as readonly string[]).includes(value);
}
