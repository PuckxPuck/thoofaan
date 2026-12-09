"use client";

import { Navigation2 } from "lucide-react";
import type { Dictionary } from "@/i18n";
import type { Locale } from "@/i18n/config";
import { formatNumber, formatRelative, formatTime } from "@/lib/format";
import type { ObservationsPayload } from "@/lib/types";
import { Unavailable } from "./Section";

type Props = { data: ObservationsPayload | undefined; locale: Locale; t: Dictionary };

export function Observed({ data, locale, t }: Props) {
  if (!data) return <div className="h-28 animate-pulse rounded-xl border border-line bg-surface" aria-busy="true" />;
  if (!data.ok || data.stations.length === 0) return <div className="rounded-xl border border-line bg-surface"><Unavailable text={t.common.unavailable} /></div>;

  return (
    <ul className="grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-3">
      {data.stations.map((s) => (
        <li key={s.icao} className="bg-surface px-4 py-3">
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-sm font-medium text-ink">{s.name}</p>
            <p className="text-2xs text-ink-3 tnum" title={s.raw}>
              {formatTime(s.observedAt, locale)} · {formatRelative(s.observedAt, locale)}
            </p>
          </div>
          <p className="mt-1.5 flex items-center gap-2 text-xl font-semibold tracking-tight tnum ltr-nums">
            {s.windDir != null && (
              <Navigation2
                className="size-4 text-ink-2"
                style={{ transform: `rotate(${(s.windDir + 180) % 360}deg)` }}
                aria-label={`${s.windDir}°`}
              />
            )}
            {s.windKmh != null ? formatNumber(s.windKmh, locale) : "–"}
            <span className="text-sm font-normal text-ink-3">{t.common.kmh}</span>
            {s.gustKmh != null && (
              <span className="text-sm font-normal text-ink-2">
                · {t.storm.gust} {formatNumber(s.gustKmh, locale)}
              </span>
            )}
          </p>
          <p className="mt-0.5 text-2xs text-ink-3 tnum">
            {s.pressure != null && `${formatNumber(s.pressure, locale)} ${t.common.hPa}`}
            {s.tempC != null && ` · ${formatNumber(s.tempC, locale)}°C`}
          </p>
        </li>
      ))}
    </ul>
  );
}
