"use client";

import type { Dictionary } from "@/i18n";
import type { Locale } from "@/i18n/config";
import { formatNumber, formatTime, formatWeekday } from "@/lib/format";
import { compass } from "@/lib/geo";
import type { ModelSeries, StormWindHour } from "@/lib/types";

const HOUR_MS = 3_600_000;
const MVT_OFFSET_MS = 5 * HOUR_MS;
const DAY_MS = 24 * HOUR_MS;
const PLOT_W = 720;
const PLOT_H = 200;
const PLOT_TOP = 8;
const Y_MIN_MAX = 130;
const GRID_KMH = [62, 89, 118] as const;
const TICK_GAP = 0.06;

export type WindRow = {
  ms: number;
  min: number | null;
  max: number | null;
  median: number | null;
  medianGust: number | null;
  modelDirDeg: number | null;
  storm: StormWindHour | null;
};

export type HourWind = { speedKmh: number; gustKmh: number | null; dirDeg: number; source: "storm" | "models" };

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Directions are averaged as unit vectors so 350 and 10 degrees give north, not south.
function meanDirection(degrees: number[]): number | null {
  if (!degrees.length) return null;
  let x = 0;
  let y = 0;
  for (const d of degrees) {
    x += Math.sin((d * Math.PI) / 180);
    y += Math.cos((d * Math.PI) / 180);
  }
  if (x === 0 && y === 0) return null;
  return (((Math.atan2(x, y) * 180) / Math.PI) + 360) % 360;
}

// One row per hour from startMs to the last hour any source covers.
export function windRows(models: ModelSeries[], storm: StormWindHour[], startMs: number): WindRow[] {
  const byModel = models.map((m) => new Map(m.hours.map((h) => [Date.parse(h.time), h])));
  const stormByMs = new Map(storm.map((h) => [Date.parse(h.time), h]));
  const lastMs = Math.max(...byModel.flatMap((m) => [...m.keys()]), ...stormByMs.keys());
  if (!Number.isFinite(lastMs)) return [];

  const rows: WindRow[] = [];
  for (let ms = Math.ceil(startMs / HOUR_MS) * HOUR_MS; ms <= lastMs; ms += HOUR_MS) {
    const hours = byModel.flatMap((m) => m.get(ms) ?? []);
    const speeds = hours.map((h) => h.speedKmh);
    const gusts = hours.flatMap((h) => (h.gustKmh == null ? [] : [h.gustKmh]));
    rows.push({
      ms,
      min: speeds.length ? Math.min(...speeds) : null,
      max: speeds.length ? Math.max(...speeds) : null,
      median: median(speeds),
      medianGust: median(gusts),
      modelDirDeg: meanDirection(hours.map((h) => h.dirDeg)),
      storm: stormByMs.get(ms) ?? null,
    });
  }
  return rows;
}

export function rowWind(row: WindRow | undefined): HourWind | null {
  if (!row) return null;
  if (row.storm) return { speedKmh: row.storm.speedKmh, gustKmh: row.storm.gustKmh, dirDeg: row.storm.dirDeg, source: "storm" };
  if (row.median == null || row.modelDirDeg == null) return null;
  return { speedKmh: row.median, gustKmh: row.medianGust, dirDeg: row.modelDirDeg, source: "models" };
}

// The storm model peak when there is one, else the model median peak, from the hour containing nowMs onward.
export function peakIndex(rows: WindRow[], nowMs: number): number {
  const pick = (value: (r: WindRow) => number | null) =>
    rows.reduce((best, r, i) => {
      const v = value(r);
      if (v == null || r.ms + HOUR_MS <= nowMs) return best;
      return best < 0 || v > (value(rows[best]) ?? -Infinity) ? i : best;
    }, -1);
  const storm = pick((r) => r.storm?.speedKmh ?? null);
  return storm >= 0 ? storm : pick((r) => r.median);
}

type Segment = { ms: number; v: number }[];

function segments(rows: WindRow[], value: (r: WindRow) => number | null): Segment[] {
  const out: Segment[] = [];
  let current: Segment = [];
  for (const r of rows) {
    const v = value(r);
    if (v == null) {
      if (current.length) out.push(current);
      current = [];
    } else current.push({ ms: r.ms, v });
  }
  if (current.length) out.push(current);
  return out;
}

export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
}

type Props = {
  rows: WindRow[];
  selected: number;
  onSelect: (index: number) => void;
  nowMs: number;
  modelLabels: string[];
  locale: Locale;
  t: Dictionary;
};

export function IslandWindChart({ rows, selected, onSelect, nowMs, modelLabels, locale, t }: Props) {
  const tw = t.islandWind;
  const kmh = (v: number) => `${formatNumber(Math.round(v), locale)} ${t.common.kmh}`;
  const when = (ms: number) => `${formatWeekday(ms, locale)} ${formatTime(ms, locale)}`;

  const start = rows[0].ms;
  const end = rows[rows.length - 1].ms;
  const span = Math.max(HOUR_MS, end - start);
  const hasStorm = rows.some((r) => r.storm);
  const hasModels = rows.some((r) => r.median != null);
  const peakValue = Math.max(0, ...rows.flatMap((r) => [r.max ?? 0, r.storm?.gustKmh ?? 0]));
  const yMax = Math.max(Y_MIN_MAX, Math.ceil((peakValue * 1.08) / 10) * 10);

  const x = (ms: number) => ((ms - start) / span) * PLOT_W;
  const y = (v: number) => PLOT_H - (v / yMax) * (PLOT_H - PLOT_TOP);
  const xPct = (ms: number) => `${((ms - start) / span) * 100}%`;
  const yPct = (v: number) => `${(y(v) / PLOT_H) * 100}%`;
  const line = (segs: Segment[]) =>
    segs.map((s) => s.map((p, i) => `${i ? "L" : "M"}${x(p.ms).toFixed(1)} ${y(p.v).toFixed(1)}`).join(" ")).join(" ");
  const band = segments(rows, (r) => r.max)
    .map((top) => {
      const bottom = [...top].reverse().map((p) => rows.find((r) => r.ms === p.ms)!.min!);
      const upper = top.map((p, i) => `${i ? "L" : "M"}${x(p.ms).toFixed(1)} ${y(p.v).toFixed(1)}`).join(" ");
      const lower = [...top].reverse().map((p, i) => `L${x(p.ms).toFixed(1)} ${y(bottom[i]).toFixed(1)}`).join(" ");
      return `${upper} ${lower} Z`;
    })
    .join(" ");

  const showNow = nowMs >= start && nowMs <= end;
  const nowFrac = (nowMs - start) / span;
  const dayTicks = rows
    .filter((r) => (r.ms + MVT_OFFSET_MS) % DAY_MS === 0)
    .filter((r) => !showNow || Math.abs((r.ms - start) / span - nowFrac) > TICK_GAP)
    .map((r) => r.ms);

  const row = rows[selected];
  const wind = rowWind(row);
  const peakRow = rows[peakIndex(rows, nowMs)];
  const peak = rowWind(peakRow);
  const sourceLabel = (w: HourWind) => (w.source === "storm" ? tw.sourceStorm : tw.sourceModels);
  const readout = wind
    ? [
        kmh(wind.speedKmh),
        wind.gustKmh != null ? fill(tw.gusts, { n: formatNumber(Math.round(wind.gustKmh), locale) }) : null,
        fill(tw.from, { dir: compass(wind.dirDeg) }),
        sourceLabel(wind),
      ]
        .filter(Boolean)
        .join(" · ")
    : t.common.unavailable;

  const peakText =
    peak && peakRow
      ? fill(peak.gustKmh != null ? tw.peakLine : tw.peakLineNoGust, {
          speed: kmh(peak.speedKmh),
          gust: formatNumber(Math.round(peak.gustKmh ?? 0), locale),
          time: when(peakRow.ms),
          source: sourceLabel(peak),
        })
      : null;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 pt-3 text-2xs text-ink-3" dir="ltr">
        {hasModels && (
          <>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-4 rounded-sm border border-line bg-surface-2" aria-hidden="true" />
              {tw.legendRange}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-4 bg-ink-3" aria-hidden="true" />
              {tw.legendMedian}
            </span>
          </>
        )}
        {hasStorm && (
          <>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-4 bg-storm" aria-hidden="true" />
              {tw.legendStorm}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0 w-4 border-t-2 border-dashed border-storm" aria-hidden="true" />
              {tw.legendGust}
            </span>
          </>
        )}
      </div>

      <figure dir="ltr" role="img" className="m-0 px-4 pt-3" aria-label={peakText ? `${tw.chartLabel}. ${peakText}` : tw.chartLabel}>
        <div className="relative h-[168px] sm:h-[200px]">
          <svg viewBox={`0 0 ${PLOT_W} ${PLOT_H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden="true">
            {GRID_KMH.map((v) => (
              <line key={v} x1={0} x2={PLOT_W} y1={y(v)} y2={y(v)} stroke="var(--line)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            ))}
            <line x1={0} x2={PLOT_W} y1={PLOT_H} y2={PLOT_H} stroke="var(--line-strong)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            {band && <path d={band} fill="var(--surface-2)" />}
            <path d={line(segments(rows, (r) => r.median))} fill="none" stroke="var(--ink-3)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
            <path
              d={line(segments(rows, (r) => r.storm?.gustKmh ?? null))}
              fill="none"
              stroke="var(--storm)"
              strokeWidth={1.5}
              strokeDasharray="4 3"
              vectorEffect="non-scaling-stroke"
            />
            <path d={line(segments(rows, (r) => r.storm?.speedKmh ?? null))} fill="none" stroke="var(--storm)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
            {showNow && (
              <line x1={x(nowMs)} x2={x(nowMs)} y1={0} y2={PLOT_H} stroke="var(--ink-3)" strokeWidth={1} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
            )}
            {row && <line x1={x(row.ms)} x2={x(row.ms)} y1={0} y2={PLOT_H} stroke="var(--ink)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />}
          </svg>
          {GRID_KMH.map((v, i) => (
            <span key={v} className="pointer-events-none absolute left-0 -translate-y-full pb-0.5 text-2xs text-ink-3 tnum" style={{ top: yPct(v) }} aria-hidden="true">
              {i === GRID_KMH.length - 1 ? `${v} ${t.common.kmh}` : v}
            </span>
          ))}
          {row?.median != null && (
            <span
              className="pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-surface bg-ink-3"
              style={{ left: xPct(row.ms), top: yPct(row.median) }}
              aria-hidden="true"
            />
          )}
          {row?.storm && (
            <span
              className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-surface bg-storm"
              style={{ left: xPct(row.ms), top: yPct(row.storm.speedKmh) }}
              aria-hidden="true"
            />
          )}
        </div>
        <div className="relative mt-1.5 h-4 text-2xs text-ink-3 tnum" aria-hidden="true">
          {showNow && (
            <span className="absolute -translate-x-1/2 font-medium text-ink" style={{ left: xPct(nowMs) }}>
              {t.common.now}
            </span>
          )}
          {dayTicks.map((ms) => (
            <span key={ms} className="absolute -translate-x-1/2" style={{ left: xPct(ms) }}>
              {formatWeekday(ms, locale)}
            </span>
          ))}
        </div>
      </figure>

      <div className="px-4 pt-4">
        <div className="flex items-center gap-3" dir="ltr">
          <input
            type="range"
            min={0}
            max={rows.length - 1}
            value={selected}
            onChange={(e) => onSelect(Number(e.target.value))}
            aria-label={tw.hour}
            aria-valuetext={row ? `${when(row.ms)}, ${readout}` : undefined}
            className="min-w-0 flex-1 accent-[var(--storm)]"
          />
          <span className="shrink-0 text-sm font-medium text-ink tnum">{row ? when(row.ms) : ""}</span>
        </div>
        <p className="mt-1 text-sm text-ink-2 tnum">{readout}</p>
      </div>

      {peakText && <p className="px-4 pt-3 text-sm font-medium text-ink tnum">{peakText}</p>}
      {!hasStorm && <p className="px-4 pt-1 text-2xs text-ink-3">{tw.noStorm}</p>}

      <p className="mt-4 border-t border-line px-4 py-2.5 text-2xs text-ink-3">
        {modelLabels.length > 0 && <>{fill(tw.modelsSource, { models: modelLabels.join(", ") })} </>}
        {tw.stormSource}{" "}
        <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer" className="underline hover:text-ink">
          Weather data by Open-Meteo.com
        </a>
      </p>
    </div>
  );
}
