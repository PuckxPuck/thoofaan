"use client";

import { ShieldAlert, ShieldCheck } from "lucide-react";
import { useState } from "react";
import type { Dictionary } from "@/i18n";
import type { Locale } from "@/i18n/config";
import { formatDayTime } from "@/lib/format";
import type { Alert, AlertLevel, AlertsPayload } from "@/lib/types";

export const LEVEL_STYLE: Record<AlertLevel, { background: string; color: string }> = {
  white: { background: "var(--alert-white-bg)", color: "var(--alert-white-ink)" },
  yellow: { background: "var(--alert-yellow-bg)", color: "var(--alert-yellow-ink)" },
  orange: { background: "var(--alert-orange-bg)", color: "var(--alert-orange-ink)" },
  red: { background: "var(--alert-red-bg)", color: "var(--alert-red-ink)" },
};

const LEVEL_RANK: Record<AlertLevel, number> = { white: 0, yellow: 1, orange: 2, red: 3 };

// The strongest active alert covering the atoll; the newest wins a tie.
export function alertFor(alerts: Alert[], code: string): Alert | null {
  return (
    alerts
      .filter((a) => a.atolls.length === 0 || a.atolls.includes(code as Alert["atolls"][number]))
      .sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level] || Date.parse(b.issued) - Date.parse(a.issued))[0] ?? null
  );
}

export function AlertChip({ level, t }: { level: AlertLevel; t: Dictionary }) {
  return (
    <span
      className="inline-flex items-center rounded-md border border-line-strong px-2 py-0.5 text-2xs font-semibold whitespace-nowrap"
      style={LEVEL_STYLE[level]}
    >
      {t.alert.levels[level]}
    </span>
  );
}

type Props = { data: AlertsPayload | undefined; error: boolean; atollCode: string; locale: Locale; t: Dictionary };

export function AlertPanel({ data, error, atollCode, locale, t }: Props) {
  const [showOriginal, setShowOriginal] = useState(false);
  const alert = data ? alertFor(data.alerts, atollCode) : null;

  if (!data && !error) {
    return <div className="h-32 animate-pulse rounded-xl border border-line bg-surface" aria-busy="true" />;
  }

  if (!alert) {
    return (
      <div className="flex items-center gap-3 rounded-xl border border-line bg-surface px-4 py-4">
        <ShieldCheck className="size-5 shrink-0 text-ink-3" aria-hidden="true" />
        <div className="text-sm">
          <p className="font-medium">{error || !data?.ok ? t.common.unavailable : t.alert.none}</p>
          <p className="text-ink-3">{t.common.source}: MET Maldives</p>
        </div>
      </div>
    );
  }

  const useDhivehi = locale === "dv" && alert.dv && !showOriginal;
  const headline = useDhivehi ? alert.dv!.headline : alert.headline;
  const description = useDhivehi ? alert.dv!.description : alert.description;
  const area = useDhivehi ? alert.dv!.areaText : alert.areaText;
  const englishOnly = locale !== "en" && !useDhivehi;

  return (
    <article className="overflow-hidden rounded-xl border border-line-strong bg-surface" aria-live="polite">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3" style={LEVEL_STYLE[alert.level]}>
        <ShieldAlert className="size-5 shrink-0" aria-hidden="true" />
        <p className="text-base font-semibold">{t.alert.levels[alert.level]}</p>
        <p className="ms-auto text-2xs font-medium opacity-80 tnum">
          {t.common.issued} {formatDayTime(alert.issued, locale)}
        </p>
      </header>
      <div className="space-y-3 px-4 py-4">
        <div className="space-y-3" lang={useDhivehi ? "dv" : "en"} dir={useDhivehi ? "rtl" : "ltr"}>
          {headline && headline !== description && <p className="font-medium text-ink">{headline}</p>}
          <p className="text-[15px] leading-relaxed text-ink-2">{description}</p>
          {!useDhivehi && alert.instruction && <p className="text-[15px] leading-relaxed text-ink">{alert.instruction}</p>}
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-ink-3">{t.alert.area}</dt>
          <dd className="text-ink" lang={useDhivehi ? "dv" : "en"}>
            <bdi>{area}</bdi>
          </dd>
          {alert.expires && (
            <>
              <dt className="text-ink-3">{t.common.until}</dt>
              <dd className="text-ink tnum">{formatDayTime(alert.expires, locale)}</dd>
            </>
          )}
        </dl>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-2xs text-ink-3">
          <span>
            {t.common.source}:{" "}
            {alert.link ? (
              <a href={alert.link} className="underline hover:text-ink" target="_blank" rel="noopener noreferrer">MET Maldives</a>
            ) : (
              "MET Maldives"
            )}
            {englishOnly && ` · ${t.alert.englishOnly}`}
          </span>
          {locale === "dv" && alert.dv && (
            <button type="button" onClick={() => setShowOriginal((v) => !v)} className="underline hover:text-ink">
              {showOriginal ? "ދިވެހި" : "English"}
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
