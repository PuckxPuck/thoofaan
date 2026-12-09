"use client";

import type { Locale } from "@/i18n/config";
import { formatWeekday } from "@/lib/format";
import { distanceKm, type TrackSample } from "@/lib/geo";

// Beaufort-aligned gust bands, km/h: strong breeze, gale, storm, hurricane force.
export const WIND_BANDS = [40, 62, 89, 118] as const;

export function windBand(kmh: number): number {
  return WIND_BANDS.filter((edge) => kmh >= edge).length;
}

const BAND_VAR = ["--wind-0", "--wind-1", "--wind-2", "--wind-3", "--wind-4"];

type Props = {
  times: string[];
  gusts: number[];
  samples: TrackSample[];
  lat: number;
  lon: number;
  locale: Locale;
  compact?: boolean;
  label: string;
  nowLabel: string;
};

const PLOT_W = 720;

export function ApproachStrip({ times, gusts, samples, lat, lon, locale, compact = false, label, nowLabel }: Props) {
  if (times.length === 0) return null;
  const start = Date.parse(times[0]);
  const end = Date.parse(times[times.length - 1]);
  const span = Math.max(1, end - start);
  const x = (t: number) => ((t - start) / span) * PLOT_W;

  const height = compact ? 22 : 96;
  const barTop = compact ? 0 : 56;
  const barH = compact ? 22 : 40;
  const lineH = compact ? 0 : 50;

  const inWindow = samples.filter((s) => s.time >= start && s.time <= end);
  const distances = inWindow.map((s) => ({ t: s.time, d: distanceKm(s.lat, s.lon, lat, lon) }));
  const maxD = Math.max(1, ...distances.map((p) => p.d));
  const closest = distances.reduce<{ t: number; d: number } | null>((best, p) => (!best || p.d < best.d ? p : best), null);
  const path = distances.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.t).toFixed(1)} ${(4 + (p.d / maxD) * (lineH - 8)).toFixed(1)}`).join(" ");
  const barW = PLOT_W / times.length;

  const dayTicks = times
    .map((t, i) => ({ t, i }))
    .filter(({ t, i }) => t.slice(11, 13) === "00" && i >= 4);

  return (
    <figure dir="ltr" className="m-0" aria-label={label}>
      <div className="relative" style={{ height }}>
        <svg viewBox={`0 0 ${PLOT_W} ${height}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden="true">
          {gusts.map((g, i) => (
            <rect
              key={times[i]}
              x={i * barW}
              y={barTop}
              width={barW + 0.5}
              height={barH}
              fill={`var(${BAND_VAR[windBand(g)]})`}
            />
          ))}
          {!compact && path && (
            <path d={path} fill="none" stroke="var(--storm)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
          )}
          {!compact && closest && (
            <line x1={x(closest.t)} x2={x(closest.t)} y1={0} y2={height} stroke="var(--storm)" strokeWidth={1} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
          )}
          {dayTicks.map(({ i }) => (
            <line key={i} x1={i * barW} x2={i * barW} y1={barTop} y2={barTop + barH} stroke="var(--surface)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
          ))}
          <line x1={0} x2={0} y1={0} y2={height} stroke="var(--ink)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
        </svg>
      </div>
      {!compact && (
        <div className="relative mt-1.5 h-4 text-2xs text-ink-3 tnum">
          <span className="absolute start-0 font-medium text-ink">{nowLabel}</span>
          {dayTicks.map(({ t, i }) => (
            <span key={t} className="absolute -translate-x-1/2" style={{ left: `${(i / times.length) * 100}%` }}>
              {formatWeekday(t, locale)}
            </span>
          ))}
        </div>
      )}
    </figure>
  );
}
