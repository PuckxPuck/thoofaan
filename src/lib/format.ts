import type { Locale } from "@/i18n/config";

const TIME_ZONE = "Indian/Maldives";

// Western digits everywhere: Maldivian and South Asian readers see them on every official bulletin.
const intlLocale = (locale: Locale) => `${locale}-u-nu-latn`;

export function formatTime(iso: string | number, locale: Locale): string {
  return new Intl.DateTimeFormat(intlLocale(locale), { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: TIME_ZONE }).format(new Date(iso));
}

export function formatDayTime(iso: string | number, locale: Locale): string {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: TIME_ZONE,
  }).format(new Date(iso));
}

export function formatWeekday(iso: string | number, locale: Locale): string {
  return new Intl.DateTimeFormat(intlLocale(locale), { weekday: "short", timeZone: TIME_ZONE }).format(new Date(iso));
}

export function formatRelative(iso: string | number, locale: Locale): string {
  const diffMinutes = Math.round((new Date(iso).getTime() - Date.now()) / 60_000);
  const rtf = new Intl.RelativeTimeFormat(intlLocale(locale), { numeric: "auto", style: "short" });
  if (Math.abs(diffMinutes) < 60) return rtf.format(diffMinutes, "minute");
  const diffHours = Math.round(diffMinutes / 60);
  if (Math.abs(diffHours) < 48) return rtf.format(diffHours, "hour");
  return rtf.format(Math.round(diffHours / 24), "day");
}

export function formatNumber(value: number, locale: Locale, digits = 0): string {
  return new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(value);
}

export function isStale(iso: string, hours = 6): boolean {
  return Date.now() - new Date(iso).getTime() > hours * 3_600_000;
}
