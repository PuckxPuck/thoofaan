"use client";

import type { Dictionary } from "@/i18n";
import type { Locale } from "@/i18n/config";
import { formatRelative } from "@/lib/format";
import type { NewsPayload } from "@/lib/types";
import { Unavailable } from "./Section";

type Props = { data: NewsPayload | undefined; locale: Locale; t: Dictionary };

export function News({ data, locale, t }: Props) {
  if (!data) return <div className="h-48 animate-pulse rounded-xl border border-line bg-surface" aria-busy="true" />;
  if (!data.ok || data.items.length === 0) return <div className="rounded-xl border border-line bg-surface"><Unavailable text={t.common.unavailable} /></div>;

  return (
    <div className="rounded-xl border border-line bg-surface">
      <ul>
        {data.items.slice(0, 12).map((item) => (
          <li key={item.id} className="border-b border-line last:border-0">
            <a
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              className="grid grid-cols-[1fr_auto] gap-x-4 px-4 py-3 hover:bg-surface-2"
            >
              <span
                className={`text-[15px] leading-snug text-ink ${item.lang === "dv" ? "font-[family-name:var(--font-script)]" : ""}`}
                dir={item.lang === "dv" ? "rtl" : "ltr"}
                lang={item.lang}
              >
                {item.title}
              </span>
              <span className="text-end text-2xs text-ink-3 tnum whitespace-nowrap">
                {formatRelative(item.published, locale)}
              </span>
              <span className="mt-1 text-2xs text-ink-3">{item.source}</span>
            </a>
          </li>
        ))}
      </ul>
      <p className="border-t border-line px-4 py-2.5 text-2xs text-ink-3">{t.news.note}</p>
    </div>
  );
}
