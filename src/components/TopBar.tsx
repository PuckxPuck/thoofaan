"use client";

import { Languages } from "lucide-react";
import { useRouter } from "next/navigation";
import type { Dictionary } from "@/i18n";
import { LOCALES, LOCALE_LABELS, type Locale } from "@/i18n/config";
import { Brand } from "./Brand";

type Props = { locale: Locale; t: Dictionary; atollQuery: string };

export function TopBar({ locale, t, atollQuery }: Props) {
  const router = useRouter();
  const links = [
    { href: "#map", label: t.nav.map },
    { href: "#atolls", label: t.nav.atolls },
    { href: "#cameras", label: t.nav.cameras },
    { href: "#updates", label: t.nav.updates },
    { href: "#safety", label: t.nav.safety },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-bg/90 backdrop-blur-md supports-[backdrop-filter]:bg-bg/75">
      <div className="mx-auto flex h-14 max-w-[1280px] items-center gap-6 px-4 sm:px-6">
        <a href={locale === "en" ? "/" : `/${locale}`} className="shrink-0" aria-label="Thoofaan">
          <Brand />
        </a>
        <nav aria-label="Sections" className="hidden items-center gap-5 text-sm text-ink-2 lg:flex">
          {links.map((l) => (
            <a key={l.href} href={l.href} className="hover:text-ink">
              {l.label}
            </a>
          ))}
        </nav>
        <label className="relative ms-auto flex items-center">
          <span className="sr-only">{t.common.language}</span>
          <Languages className="pointer-events-none absolute start-2.5 size-4 text-ink-3" aria-hidden="true" />
          <select
            value={locale}
            onChange={(e) => {
              const next = e.target.value as Locale;
              router.push(`${next === "en" ? "/" : `/${next}`}${atollQuery}`);
            }}
            className="h-9 appearance-none rounded-lg border border-line-strong bg-surface ps-8 pe-3 text-sm text-ink hover:border-ink-3"
          >
            {LOCALES.map((l) => (
              <option key={l} value={l} lang={l}>
                {LOCALE_LABELS[l]}
              </option>
            ))}
          </select>
        </label>
      </div>
    </header>
  );
}
