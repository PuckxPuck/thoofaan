"use client";

import type { Dictionary } from "@/i18n";
import type { Locale } from "@/i18n/config";
import { formatNumber, formatTime, formatWeekday } from "@/lib/format";
import { compass } from "@/lib/geo";
import type { SeaHour } from "@/lib/types";
import { fill } from "./IslandWindChart";

const HOUR_MS = 3_600_000;
const MVT_OFFSET_MS = 5 * HOUR_MS;
const DAY_MS = 24 * HOUR_MS;
const PLOT_W = 720;
const PLOT_H = 200;
const PLOT_TOP = 8;
const TICK_GAP = 0.06;
const HIGH_PERCENTILE = 0.75;
const MIN_Y_SPAN_M = 1;

export type SeaRow = SeaHour & { ms: number };

// One row per hour the marine forecast covers between startMs and endMs.
export function seaRows(hours: SeaHour[], startMs: number, endMs: number): SeaRow[] {
  return hours
    .map((h) => ({ ...h, ms: Date.parse(h.time) }))
    .filter((r) => r.ms >= startMs - HOUR_MS / 2 && r.ms <= endMs + HOUR_MS / 2)
    .sort((a, b) => a.ms - b.ms);
}

// Swell for the 3D view; the total wave period stands in when the swell period is missing.
export function rowSwell(row: SeaRow | undefined): { fromDeg: number; periodS: number; heightM: number | null } | null {
  const periodS = row?.swellPeriodS ?? row?.wavePeriodS ?? null;
  if (!row || row.swellFromDeg == null || periodS == null || periodS <= 0) return null;
  return { fromDeg: row.swellFromDeg, periodS, heightM: row.swellM };
}

function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = p * (sorted.length - 1);
  const lo = Math.floor(at);
  const hi = Math.min(sorted.length - 1, lo + 1);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo);
}

// Hours where the sea level and the wave height are both in the top quarter of the shown window.
export function highWaterFlags(rows: SeaRow[]): boolean[] {
  const seaCut = percentile(rows.flatMap((r) => (r.seaLevelM == null ? [] : [r.seaLevelM])), HIGH_PERCENTILE);
  const waveCut = percentile(rows.flatMap((r) => (r.waveM == null ? [] : [r.waveM])), HIGH_PERCENTILE);
  return rows.map((r) => seaCut != null && waveCut != null && r.seaLevelM != null && r.waveM != null && r.seaLevelM >= seaCut && r.waveM >= waveCut);
}

type Run = { start: number; end: number };

function runsOf(flags: boolean[]): Run[] {
  const runs: Run[] = [];
  flags.forEach((on, i) => {
    if (!on) return;
    const last = runs[runs.length - 1];
    if (last && last.end === i - 1) last.end = i;
    else runs.push({ start: i, end: i });
  });
  return runs;
}

// The selected hour when no wind chart drives it: the highest future sea level.
export function seaDefaultIndex(rows: SeaRow[], nowMs: number): number {
  return rows.reduce((best, r, i) => {
    if (r.seaLevelM == null || r.ms + HOUR_MS <= nowMs) return best;
    return best < 0 || r.seaLevelM > (rows[best].seaLevelM ?? -Infinity) ? i : best;
  }, -1);
}

type Segment = { ms: number; v: number }[];

function segments(rows: SeaRow[], value: (r: SeaRow) => number | null): Segment[] {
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

type Props = {
  rows: SeaRow[];
  // Index into rows, or -1 when the selected hour is outside the marine forecast.
  selected: number;
  // Only when no wind chart is shown: the sea chart then carries the hour slider itself.
  onSelect?: (index: number) => void;
  nowMs: number;
  locale: Locale;
  t: Dictionary;
};

export function IslandSeaChart({ rows, selected, onSelect, nowMs, locale, t }: Props) {
  const ts = t.islandSea;
  const m = t.common.m;
  const metres = (v: number) => `${formatNumber(v, locale, 1)} ${m}`;
  const signed = (v: number) => `${v > 0 ? "+" : ""}${formatNumber(v, locale, 1)} ${m}`;
  const when = (ms: number) => `${formatWeekday(ms, locale)} ${formatTime(ms, locale)}`;

  const start = rows[0].ms;
  const end = rows[rows.length - 1].ms;
  const span = Math.max(HOUR_MS, end - start);
  const values = rows.flatMap((r) => [r.seaLevelM, r.waveM, r.swellM].filter((v): v is number => v != null));
  const yMin = Math.min(0, Math.floor(Math.min(0, ...values) * 2) / 2);
  const yMax = Math.max(yMin + MIN_Y_SPAN_M, Math.ceil(Math.max(...values, 0) * 1.08 * 2) / 2);
  const gridStep = yMax - yMin > 3 ? 1 : 0.5;
  const grid: number[] = [];
  for (let v = Math.ceil(yMin / gridStep) * gridStep; v <= yMax + 1e-9; v += gridStep) grid.push(Math.round(v * 10) / 10);

  const x = (ms: number) => ((ms - start) / span) * PLOT_W;
  const y = (v: number) => PLOT_H - ((v - yMin) / (yMax - yMin)) * (PLOT_H - PLOT_TOP);
  const xPct = (ms: number) => `${((ms - start) / span) * 100}%`;
  const yPct = (v: number) => `${(y(v) / PLOT_H) * 100}%`;
  const line = (segs: Segment[]) =>
    segs.map((s) => s.map((p, i) => `${i ? "L" : "M"}${x(p.ms).toFixed(1)} ${y(p.v).toFixed(1)}`).join(" ")).join(" ");

  const flags = highWaterFlags(rows);
  const halfHour = (HOUR_MS / 2 / span) * PLOT_W;
  const shaded = runsOf(flags).map((r) => ({ x0: Math.max(0, x(rows[r.start].ms) - halfHour), x1: Math.min(PLOT_W, x(rows[r.end].ms) + halfHour) }));

  const futureFlags = flags.map((on, i) => on && rows[i].ms + HOUR_MS > nowMs);
  const peakRun = runsOf(futureFlags).reduce<Run | null>((best, r) => {
    const top = (run: Run) => Math.max(...rows.slice(run.start, run.end + 1).map((row) => row.seaLevelM ?? -Infinity));
    return !best || top(r) > top(best) ? r : best;
  }, null);
  const summary = peakRun
    ? (() => {
        const inRun = rows.slice(peakRun.start, peakRun.end + 1);
        const first = inRun[0].ms;
        const last = inRun[inRun.length - 1].ms;
        return fill(ts.highLine, {
          time: first === last ? when(first) : fill(ts.timeRange, { start: when(first), end: formatTime(last, locale) }),
          sea: signed(Math.max(...inRun.map((r) => r.seaLevelM ?? -Infinity))),
          waves: metres(Math.max(...inRun.map((r) => r.waveM ?? 0))),
        });
      })()
    : ts.noHigh;

  const showNow = nowMs >= start && nowMs <= end;
  const nowFrac = (nowMs - start) / span;
  const dayTicks = rows
    .filter((r) => (r.ms + MVT_OFFSET_MS) % DAY_MS === 0)
    .filter((r) => !showNow || Math.abs((r.ms - start) / span - nowFrac) > TICK_GAP)
    .map((r) => r.ms);

  const row = selected >= 0 ? rows[selected] : undefined;
  const swellPeriod = row?.swellPeriodS ?? null;
  const readout = row
    ? [
        row.seaLevelM != null ? fill(ts.seaLevel, { v: signed(row.seaLevelM) }) : null,
        row.waveM != null ? fill(ts.waves, { v: metres(row.waveM) }) : null,
        row.swellM != null
          ? [
              fill(ts.swell, { v: metres(row.swellM) }),
              swellPeriod != null ? fill(ts.period, { n: formatNumber(swellPeriod, locale, 1) }) : null,
              row.swellFromDeg != null ? t.islandWind.from.replace("{dir}", compass(row.swellFromDeg)) : null,
            ]
              .filter(Boolean)
              .join(", ")
          : null,
      ]
        .filter(Boolean)
        .join(" · ") || t.common.unavailable
    : ts.outsideHour;

  const hasSwell = rows.some((r) => r.swellM != null);
  const hasWaves = rows.some((r) => r.waveM != null);
  const hasSea = rows.some((r) => r.seaLevelM != null);

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 pt-3 text-2xs text-ink-3" dir="ltr">
        {hasSea && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-4 bg-ink-2" aria-hidden="true" />
            {ts.legendSea}
          </span>
        )}
        {hasWaves && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-4 bg-ink-3" aria-hidden="true" />
            {ts.legendWaves}
          </span>
        )}
        {hasSwell && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0 w-4 border-t-2 border-dashed border-ink-3" aria-hidden="true" />
            {ts.legendSwell}
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-4 rounded-sm opacity-25" style={{ background: "var(--wind-3)" }} aria-hidden="true" />
          {ts.legendHigh}
        </span>
      </div>

      <figure dir="ltr" role="img" className="m-0 px-4 pt-3" aria-label={`${ts.chartLabel}. ${summary}`}>
        <div className="relative h-[168px] sm:h-[200px]">
          <svg viewBox={`0 0 ${PLOT_W} ${PLOT_H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden="true">
            {shaded.map((s) => (
              <rect key={s.x0} x={s.x0} y={0} width={s.x1 - s.x0} height={PLOT_H} fill="var(--wind-3)" fillOpacity={0.16} />
            ))}
            {grid.map((v) => (
              <line
                key={v}
                x1={0}
                x2={PLOT_W}
                y1={y(v)}
                y2={y(v)}
                stroke={v === 0 ? "var(--line-strong)" : "var(--line)"}
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            ))}
            <path d={line(segments(rows, (r) => r.waveM))} fill="none" stroke="var(--ink-3)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
            <path
              d={line(segments(rows, (r) => r.swellM))}
              fill="none"
              stroke="var(--ink-3)"
              strokeWidth={1.5}
              strokeDasharray="4 3"
              vectorEffect="non-scaling-stroke"
            />
            <path d={line(segments(rows, (r) => r.seaLevelM))} fill="none" stroke="var(--ink-2)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
            {showNow && (
              <line x1={x(nowMs)} x2={x(nowMs)} y1={0} y2={PLOT_H} stroke="var(--ink-3)" strokeWidth={1} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
            )}
            {row && <line x1={x(row.ms)} x2={x(row.ms)} y1={0} y2={PLOT_H} stroke="var(--ink)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />}
          </svg>
          {grid.map((v, i) => (
            <span key={v} className="pointer-events-none absolute left-0 -translate-y-full pb-0.5 text-2xs text-ink-3 tnum" style={{ top: yPct(v) }} aria-hidden="true">
              {i === grid.length - 1 ? `${formatNumber(v, locale, 1)} ${m}` : formatNumber(v, locale, 1)}
            </span>
          ))}
          {row?.seaLevelM != null && (
            <span
              className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-surface bg-ink-2"
              style={{ left: xPct(row.ms), top: yPct(row.seaLevelM) }}
              aria-hidden="true"
            />
          )}
          {row?.waveM != null && (
            <span
              className="pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-surface bg-ink-3"
              style={{ left: xPct(row.ms), top: yPct(row.waveM) }}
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
        {onSelect && (
          <div className="flex items-center gap-3" dir="ltr">
            <input
              type="range"
              min={0}
              max={rows.length - 1}
              value={Math.max(0, selected)}
              onChange={(e) => onSelect(Number(e.target.value))}
              aria-label={t.islandWind.hour}
              aria-valuetext={row ? `${when(row.ms)}, ${readout}` : undefined}
              className="min-w-0 flex-1 accent-[var(--storm)]"
            />
            <span className="shrink-0 text-sm font-medium text-ink tnum">{row ? when(row.ms) : ""}</span>
          </div>
        )}
        <p className="mt-1 text-sm text-ink-2 tnum">
          {!onSelect && row && <span className="me-1.5 font-medium text-ink">{when(row.ms)}</span>}
          {readout}
        </p>
      </div>

      <p className="px-4 pt-3 text-sm font-medium text-ink tnum">{summary}</p>

      <p className="mt-4 border-t border-line px-4 py-2.5 text-2xs text-ink-3">
        {ts.chartCaption} {ts.source}{" "}
        <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer" className="underline hover:text-ink">
          Weather data by Open-Meteo.com
        </a>
      </p>
    </div>
  );
}
