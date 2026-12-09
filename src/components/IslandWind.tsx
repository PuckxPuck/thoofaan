"use client";

import { ChevronDown, MapPin } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import islandIndex from "../../public/islands/index.json";
import { useIslandSea, useIslandWind } from "@/hooks/useLiveData";
import { useNow } from "@/hooks/useNow";
import type { Dictionary } from "@/i18n";
import type { Locale } from "@/i18n/config";
import { atollByCode } from "@/lib/atolls";
import { formatDayTime, formatNumber } from "@/lib/format";
import { closestApproach, type TrackSample } from "@/lib/geo";
import { stormWindSeries } from "@/lib/stormWind";
import type { IslandIndex, IslandMeta, StormPayload } from "@/lib/types";
import { ErrorBoundary } from "./ErrorBoundary";
import { IslandSeaChart, rowSwell, seaDefaultIndex, seaRows } from "./IslandSeaChart";
import { IslandWindChart, peakIndex, rowWind, windRows } from "./IslandWindChart";
import { Section, Unavailable } from "./Section";

const IslandView3D = dynamic(() => import("./IslandView3D").then((m) => m.IslandView3D), {
  ssr: false,
  loading: () => <div className="h-[380px] animate-pulse rounded-xl bg-surface-2 sm:h-[480px]" />,
});

const INDEX = islandIndex as IslandIndex;
const HOUR_MS = 3_600_000;
const HISTORY_MS = 12 * HOUR_MS;
const NEAR_MARGIN = "600px 0px";

type Ranked = { island: IslandMeta; distanceKm: number | null; approachMs: number | null; peakKmh: number | null };

function forecastWindow(storm: StormPayload | undefined): [number, number] | null {
  const times = (storm?.track ?? []).filter((p) => p.kind !== "past").map((p) => Date.parse(p.time));
  if (!storm?.track.some((p) => p.kind === "forecast") || times.length < 2) return null;
  return [Math.min(...times), Math.max(...times)];
}

function rankIslands(storm: StormPayload | undefined, samples: TrackSample[], nowMs: number): Ranked[] {
  const forecast = forecastWindow(storm);
  const ranked = INDEX.islands.map((island) => {
    const approach = closestApproach(samples, island.lat, island.lon);
    const hours = storm && forecast ? stormWindSeries(storm, island.lat, island.lon, Math.max(nowMs, forecast[0]), forecast[1]) : [];
    return {
      island,
      distanceKm: approach?.distanceKm ?? null,
      approachMs: approach?.time ?? null,
      peakKmh: hours.length ? Math.max(...hours.map((h) => h.speedKmh)) : null,
    };
  });
  // Stable sort: without a forecast track every distance is null and the index order stands.
  return ranked.sort((a, b) => (a.distanceKm ?? Number.MAX_VALUE) - (b.distanceKm ?? Number.MAX_VALUE));
}

function useNearViewport<T extends Element>() {
  const ref = useRef<T>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        setNear(true);
        observer.disconnect();
      },
      { rootMargin: NEAR_MARGIN },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, near] as const;
}

type Props = { storm: StormPayload | undefined; samples: TrackSample[]; locale: Locale; t: Dictionary };

export function IslandWind({ storm, samples, locale, t }: Props) {
  const tw = t.islandWind;
  const ts = t.islandSea;
  const now = useNow();
  const [ref, near] = useNearViewport<HTMLDivElement>();
  const ranked = useMemo(() => rankIslands(storm, samples, now), [storm, samples, now]);
  const [picked, setPicked] = useState<string | null>(null);
  const current = ranked.find((r) => r.island.slug === picked) ?? ranked[0];
  const island = current.island;
  const slug = island.slug;

  const { data: wind, error } = useIslandWind(near ? slug : null);
  const windSettled = wind?.slug === slug || Boolean(error);
  const models = useMemo(() => (wind?.slug === slug && wind.ok ? wind.models : []), [wind, slug]);

  const rows = useMemo(() => {
    if (!now || !windSettled) return [];
    const forecast = forecastWindow(storm);
    const startMs = now - HISTORY_MS;
    const stormHours = storm && forecast ? stormWindSeries(storm, island.lat, island.lon, Math.max(startMs, forecast[0]), forecast[1]) : [];
    return windRows(models, stormHours, startMs);
  }, [now, windSettled, storm, island, models]);

  const [hourPick, setHourPick] = useState<{ slug: string; ms: number } | null>(null);
  const pickedIndex = hourPick?.slug === slug ? rows.findIndex((r) => r.ms === hourPick.ms) : -1;
  const selected = pickedIndex >= 0 ? pickedIndex : Math.max(0, peakIndex(rows, now));
  const hourWind = rowWind(rows[selected]);

  const { data: sea, error: seaError } = useIslandSea(near ? slug : null);
  const seaSettled = sea?.slug === slug || Boolean(seaError);
  const seaHours = useMemo(() => (sea?.slug === slug && sea.ok ? sea.hours : []), [sea, slug]);
  // The sea chart shares the wind chart's window and hour, so one slider drives both; it has its own only without wind rows.
  const seaOwnsHour = windSettled && rows.length === 0;
  const seaHourRows = useMemo(
    () => (now ? seaRows(seaHours, now - HISTORY_MS, rows.length ? rows[rows.length - 1].ms : Infinity) : []),
    [now, seaHours, rows],
  );
  const seaPicked = hourPick?.slug === slug ? seaHourRows.findIndex((r) => r.ms === hourPick.ms) : -1;
  const seaSelected = !seaOwnsHour
    ? seaHourRows.findIndex((r) => r.ms === rows[selected]?.ms)
    : seaPicked >= 0
      ? seaPicked
      : Math.max(0, seaDefaultIndex(seaHourRows, now ?? 0));
  const hourSwell = rowSwell(seaHourRows[seaSelected]);

  const name = (i: IslandMeta) => (locale === "dv" && i.nameDv ? i.nameDv : i.name);
  const atollName = (i: IslandMeta) => {
    const atoll = atollByCode(i.atoll);
    return atoll ? (locale === "dv" ? atoll.thaana : atoll.name) : i.atoll;
  };
  const km = (d: number | null) => (d == null ? "–" : `${formatNumber(Math.round(d / 5) * 5, locale)} ${t.common.km}`);
  const peakText = (v: number | null) => (v == null ? "–" : formatNumber(Math.round(v), locale));

  const mobilePicker = (
    <label className="relative block lg:hidden">
      <span className="sr-only">{tw.choose}</span>
      <MapPin className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden="true" />
      <select
        value={slug}
        onChange={(e) => setPicked(e.target.value)}
        className="h-11 w-full appearance-none rounded-lg border border-line-strong bg-surface ps-9 pe-9 text-[15px] font-medium text-ink hover:border-ink-3"
      >
        {ranked.map((r) => (
          <option key={r.island.slug} value={r.island.slug}>
            {`${name(r.island)} · ${atollName(r.island)} · ${km(r.distanceKm)}`}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute end-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden="true" />
    </label>
  );

  return (
    <Section id="island-wind" title={tw.title} meta={tw.meta}>
      <div ref={ref} className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-12 lg:gap-6">
        <div className="lg:col-span-4">
          {mobilePicker}

          <div className="hidden overflow-hidden rounded-xl border border-line bg-surface lg:sticky lg:top-20 lg:flex lg:max-h-[calc(100dvh-7rem)] lg:flex-col">
            <div className="grid grid-cols-[minmax(0,1fr)_4.5rem_4.5rem] gap-3 border-b border-line px-4 py-2.5 text-2xs font-medium text-ink-3">
              <span>{tw.island}</span>
              <span className="text-end">{tw.closest}</span>
              <span className="text-end">{tw.peak}</span>
            </div>
            <ul aria-label={tw.choose} className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
              {ranked.map((r) => {
                const active = r.island.slug === slug;
                return (
                  <li key={r.island.slug}>
                    <button
                      type="button"
                      aria-current={active ? "true" : undefined}
                      onClick={() => setPicked(r.island.slug)}
                      className={`grid w-full grid-cols-[minmax(0,1fr)_4.5rem_4.5rem] items-baseline gap-3 px-4 py-2.5 text-start hover:bg-surface-2 ${active ? "bg-surface-2" : ""}`}
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-ink">{name(r.island)}</span>
                        <span className="block text-2xs text-ink-3">{atollName(r.island)}</span>
                      </span>
                      <span className="text-end text-sm text-ink-2 tnum">{km(r.distanceKm)}</span>
                      <span className="text-end text-sm font-semibold text-ink tnum">
                        {peakText(r.peakKmh)}
                        {r.peakKmh != null && <span className="block text-2xs font-normal text-ink-3">{t.common.kmh}</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>

        <div className="space-y-4 lg:col-span-8">
          <article className="rounded-xl border border-line bg-surface">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 pt-4">
              <h3 className="text-base font-semibold text-ink">
                {name(island)}
                <span className="ms-2 text-sm font-normal text-ink-3">{atollName(island)}</span>
              </h3>
              {current.approachMs != null && current.distanceKm != null && (
                <p className="text-2xs text-ink-3">
                  {t.atoll.closest}
                  <span className="ms-1.5 text-sm text-ink-2 tnum">
                    {formatDayTime(current.approachMs, locale)} · {km(current.distanceKm)}
                  </span>
                </p>
              )}
            </div>
            {!near || !windSettled || !now ? (
              <div className="mx-4 mt-3 mb-4 h-[300px] animate-pulse rounded-lg bg-surface-2" aria-busy="true" />
            ) : rows.length ? (
              <IslandWindChart
                rows={rows}
                selected={selected}
                onSelect={(i) => setHourPick({ slug, ms: rows[i].ms })}
                nowMs={now}
                modelLabels={models.map((m) => m.label)}
                locale={locale}
                t={t}
              />
            ) : (
              <Unavailable text={t.common.unavailable} />
            )}
          </article>

          <article className="rounded-xl border border-line bg-surface">
            <h3 className="px-4 pt-4 text-base font-semibold text-ink">{ts.title}</h3>
            {!near || !seaSettled || !windSettled || !now ? (
              <div className="mx-4 mt-3 mb-4 h-[300px] animate-pulse rounded-lg bg-surface-2" aria-busy="true" />
            ) : seaHourRows.length ? (
              <IslandSeaChart
                rows={seaHourRows}
                selected={seaSelected}
                onSelect={seaOwnsHour ? (i) => setHourPick({ slug, ms: seaHourRows[i].ms }) : undefined}
                nowMs={now}
                locale={locale}
                t={t}
              />
            ) : (
              <Unavailable text={t.common.unavailable} />
            )}
          </article>

          {near && mobilePicker}
          {near && (
            <ErrorBoundary fallback={<p className="rounded-xl border border-line bg-surface px-4 py-3 text-sm text-ink-2">{tw.unsupported}</p>}>
              <IslandView3D
                slug={slug}
                lat={island.lat}
                lon={island.lon}
                dirDeg={hourWind?.dirDeg ?? null}
                speedKmh={hourWind?.speedKmh ?? null}
                swell={hourSwell}
                locale={locale}
                t={t}
              />
            </ErrorBoundary>
          )}
        </div>
      </div>
    </Section>
  );
}
