"use client";

import type { Dictionary } from "@/i18n";
import type { Locale } from "@/i18n/config";
import { MALE } from "@/lib/atolls";
import { formatDayTime, formatNumber, formatRelative, isStale } from "@/lib/format";
import { KT_TO_KMH, compass, distanceKm, imdCategory, movement } from "@/lib/geo";
import type { StormPayload } from "@/lib/types";
import type { StormCategory } from "@/lib/geo";

const POSITION_STALE_HOURS = 9;

const IMD_TERMS: Record<string, StormCategory> = {
  "depression": "depression",
  "deep depression": "deepDepression",
  "cyclonic storm": "cyclonic",
  "severe cyclonic storm": "severe",
  "very severe cyclonic storm": "verySevere",
  "extremely severe cyclonic storm": "extremelySevere",
  "super cyclonic storm": "superCyclonic",
};

function categoryFromImd(term: string | null): StormCategory | null {
  return term ? IMD_TERMS[term.trim().toLowerCase()] ?? null : null;
}

type Props = { data: StormPayload | undefined; error: boolean; locale: Locale; t: Dictionary };

function Stat({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-2xs text-ink-3">{label}</dt>
      <dd className="mt-0.5 text-xl font-semibold tracking-tight text-ink tnum ltr-nums">
        {value}
        {unit && <span className="ms-1 text-sm font-normal text-ink-3">{unit}</span>}
      </dd>
    </div>
  );
}

export function StormPanel({ data, error, locale, t }: Props) {
  if (!data && !error) {
    return <div className="h-40 animate-pulse rounded-xl border border-line bg-surface" aria-busy="true" />;
  }

  const current = data?.current;
  if (!data?.ok || !current) {
    return (
      <div className="rounded-xl border border-line bg-surface px-4 py-4 text-sm text-ink-3">{t.storm.noTrack}</div>
    );
  }

  const category = categoryFromImd(data.officialCategory) ?? (current.source === "IMD" && current.windKt != null ? imdCategory(current.windKt) : null);
  const move = data.motion ? { speedKmh: data.motion.speedKmh, heading: compass(data.motion.headingDeg) } : movement(data.track.filter((p) => p.kind !== "forecast"));
  const fromMale = distanceKm(current.lat, current.lon, MALE.lat, MALE.lon);
  // Agencies publish a position about 3 hours after its time, every 6 hours, so up to 9 hours old is normal.
  const stale = isStale(current.time, POSITION_STALE_HOURS);

  return (
    <article className="rounded-xl border border-line bg-surface">
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 pt-4">
        <div className="flex items-center gap-2">
          <span className="size-2.5 rounded-full bg-storm" aria-hidden="true" />
          <h2 className="text-base font-semibold text-ink">{t.storm.title}</h2>
          {category && <span className="text-sm text-ink-2">· {t.storm.categories[category]}</span>}
        </div>
        <p className={`text-2xs tnum ${stale ? "font-semibold text-[var(--alert-orange-bg)]" : "text-ink-3"}`}>
          {t.storm.asOf} {formatDayTime(current.time, locale)} ({formatRelative(current.time, locale)})
          {stale && ` · ${t.common.stale}`}
        </p>
      </header>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-4 px-4 py-4 sm:grid-cols-4">
        <Stat
          label={`${t.storm.sustained} (${current.source})`}
          value={current.windKt != null ? formatNumber(current.windKt * KT_TO_KMH, locale) : "–"}
          unit={t.common.kmh}
        />
        <Stat label={t.storm.position} value={formatNumber(Math.round(fromMale / 10) * 10, locale)} unit={`${t.common.km} ${t.storm.fromMale}`} />
        <Stat
          label={t.storm.moving}
          value={move ? `${move.heading}` : "–"}
          unit={move ? `${formatNumber(move.speedKmh, locale)} ${t.common.kmh}` : undefined}
        />
        {current.pressure != null && (
          <Stat label={t.storm.pressure} value={formatNumber(current.pressure, locale)} unit={t.common.hPa} />
        )}
      </dl>
      <ul className="space-y-0.5 border-t border-line px-4 py-2.5 text-2xs text-ink-3">
        {data.sources.map((src) => (
          <li key={src.name}>
            <a className="underline hover:text-ink" href={src.url} target="_blank" rel="noopener noreferrer">{src.name}</a>
            {src.issued && <span className="tnum"> · {formatDayTime(src.issued, locale)}</span>}
            <span> · {src.note}</span>
          </li>
        ))}
      </ul>
    </article>
  );
}
