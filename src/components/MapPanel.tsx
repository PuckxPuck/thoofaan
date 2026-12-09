"use client";

import { Pause, Play } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
import { useConditions, useEnsemble, useSatellite } from "@/hooks/useLiveData";
import type { Dictionary } from "@/i18n";
import type { Locale } from "@/i18n/config";
import type { AtollCode } from "@/lib/atolls";
import { formatNumber, formatTime, formatWeekday } from "@/lib/format";
import { SAT_CREDIT, satelliteFrameUrl } from "@/lib/satellite";
import type { ConditionsPayload, EnsemblePayload, StormPayload } from "@/lib/types";
import type { AtollValues, MapOverlay } from "./StormMap";

const StormMap = dynamic(() => import("./StormMap").then((m) => m.StormMap), {
  ssr: false,
  loading: () => <div className="h-full w-full animate-pulse bg-surface-2" />,
});

type Tab = MapOverlay | "wind";

const FRAME_MS = 700;
const GALE_STEPS = [0.1, 0.3, 0.5, 0.7];
const WAVE_STEPS_M = [1.5, 2.5, 3.5, 4.5];
const LEVEL_VARS = ["--wind-1", "--wind-2", "--wind-3", "--wind-4"];

const levelOf = (value: number, steps: number[]) => steps.filter((s) => value >= s).length;

function galeValues(data: EnsemblePayload | undefined, locale: Locale): AtollValues | null {
  if (!data?.ok) return null;
  return Object.fromEntries(
    data.atolls.map((a) => [a.code, { text: `${formatNumber(Math.round(a.galeChance * 100), locale)}%`, level: levelOf(a.galeChance, GALE_STEPS) }]),
  );
}

function waveValues(data: ConditionsPayload | undefined, locale: Locale): AtollValues | null {
  if (!data?.ok) return null;
  const entries = data.atolls.flatMap((a) => {
    const waves = a.hourly.wave.filter((w): w is number => w != null);
    if (waves.length === 0) return [];
    const peak = Math.max(...waves);
    return [[a.code, { text: `${formatNumber(peak, locale, 1)} m`, level: levelOf(peak, WAVE_STEPS_M) }]];
  });
  return entries.length ? Object.fromEntries(entries) : null;
}

// Frames are downloaded once into memory so playback swaps instantly instead of refetching each step.
// The newest loads first so the map shows something at once; the rest follow a few at a time, and a
// frame EUMETSAT fails to render is retried. They stay loaded across view switches.
const FRAME_CONCURRENCY = 3;
const FRAME_RETRIES = 2;
const RETRY_DELAY_MS = 1500;

function usePreloadedFrames(frames: string[], active: boolean): Record<string, string> {
  const [loaded, setLoaded] = useState<Record<string, string>>({});
  const [wanted, setWanted] = useState(false);
  if (active && !wanted) setWanted(true);

  useEffect(() => {
    if (!wanted || frames.length === 0) return;
    const controller = new AbortController();
    const created: string[] = [];

    const load = async (frame: string) => {
      for (let attempt = 0; attempt <= FRAME_RETRIES && !controller.signal.aborted; attempt++) {
        try {
          const res = await fetch(satelliteFrameUrl(frame), { signal: controller.signal });
          if (res.ok) {
            const url = URL.createObjectURL(await res.blob());
            created.push(url);
            setLoaded((prev) => ({ ...prev, [frame]: url }));
            return;
          }
        } catch {
          if (controller.signal.aborted) return;
        }
        await new Promise((r) => setTimeout(r, RETRY_DELAY_MS * (attempt + 1)));
      }
    };

    const queue = [...frames].reverse();
    const worker = async () => {
      for (let frame = queue.shift(); frame; frame = queue.shift()) await load(frame);
    };
    (async () => {
      await load(queue.shift()!);
      await Promise.all(Array.from({ length: FRAME_CONCURRENCY }, worker));
    })();

    return () => {
      controller.abort();
      created.forEach((url) => URL.revokeObjectURL(url));
      setLoaded({});
    };
  }, [frames, wanted]);
  return loaded;
}

function StepLegend({ steps, format, note }: { steps: number[]; format: (v: number) => string; note: string }) {
  return (
    <div className="border-b border-line px-3 py-2 text-2xs text-ink-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tnum" dir="ltr">
        {steps.map((step, i) => (
          <span key={step} className="inline-flex items-center gap-1">
            <span className="size-2.5 rounded-full" style={{ background: `var(${LEVEL_VARS[i]})` }} aria-hidden="true" />
            {format(step)}+
          </span>
        ))}
      </div>
      <p className="mt-1">{note}</p>
    </div>
  );
}

function SatelliteBar({ frames, loadedCount, index, onIndex, playing, onPlaying, locale, t }: {
  frames: string[];
  loadedCount: number;
  index: number;
  onIndex: (i: number) => void;
  playing: boolean;
  onPlaying: (p: boolean) => void;
  locale: Locale;
  t: Dictionary;
}) {
  const frame = frames[index];
  return (
    <div className="border-b border-line px-3 py-2 text-2xs text-ink-3">
      <div className="flex items-center gap-3" dir="ltr">
        <button
          type="button"
          onClick={() => onPlaying(!playing)}
          disabled={loadedCount < 2}
          aria-label={playing ? t.map.pause : t.map.play}
          className="grid size-8 shrink-0 place-items-center rounded-full bg-surface-2 text-ink hover:bg-line disabled:opacity-40"
        >
          {playing ? <Pause className="size-4" aria-hidden="true" /> : <Play className="size-4" aria-hidden="true" />}
        </button>
        <input
          type="range"
          min={0}
          max={frames.length - 1}
          value={index}
          onChange={(e) => {
            onPlaying(false);
            onIndex(Number(e.target.value));
          }}
          aria-label={t.map.satellite}
          className="min-w-0 flex-1 accent-[var(--storm)]"
        />
        <span className="shrink-0 text-sm font-medium text-ink tnum">
          {frame ? `${formatWeekday(frame, locale)} ${formatTime(frame, locale)}` : ""}
          {loadedCount < frames.length && (
            <span className="ms-2 text-2xs font-normal text-ink-3">{`${formatNumber(loadedCount, locale)}/${formatNumber(frames.length, locale)}`}</span>
          )}
        </span>
      </div>
      <p className="mt-1">{t.map.satNote} {SAT_CREDIT}.</p>
    </div>
  );
}

const WINDY_SRC =
  "https://embed.windy.com/embed.html?type=map&location=coordinates&metricRain=mm&metricTemp=%C2%B0C&metricWind=km%2Fh" +
  "&zoom=5&overlay=wind&product=ecmwf&level=surface&lat=3.2&lon=75.0&detailLat=4.175&detailLon=73.509&marker=true&message=true";

type Props = { storm: StormPayload | undefined; selected: AtollCode; locale: Locale; t: Dictionary };

// Fill strengths match the map's 34, 50 and 64 kt radius layers.
const WIND_REACH = [
  { label: "63+", v: "--wind-2", fill: 14, dashed: true },
  { label: "93+", v: "--wind-3", fill: 22, dashed: false },
  { label: "118+", v: "--wind-4", fill: 32, dashed: false },
];

const INTENSITY_BANDS = [
  { v: "--wind-2", label: "62+" },
  { v: "--wind-3", label: "89+" },
  { v: "--wind-4", label: "118+" },
];

function TrackLegend({ t }: { t: Dictionary }) {
  return (
    <div className="border-b border-line px-3 py-2 text-2xs text-ink-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5" dir="ltr">
        <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 bg-storm" />{t.map.pastTrack}</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-0 w-4 border-t-2 border-dashed border-storm" />{t.map.forecast}</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-3 w-4 rounded-sm border-2 border-dotted border-ink-3" />{t.map.trackError}</span>
        <span className="inline-flex items-center gap-1.5 tnum">
          {t.map.windReach}
          {WIND_REACH.map((w) => (
            <span key={w.label} className="inline-flex items-center gap-1">
              <span className={`size-3 rounded-sm border ${w.dashed ? "border-dashed" : ""}`} style={{ borderColor: `var(${w.v})`, background: `color-mix(in srgb, var(${w.v}) ${w.fill}%, transparent)` }} aria-hidden="true" />
              {w.label}
            </span>
          ))}
        </span>
        <span className="inline-flex items-center gap-1.5 tnum">
          {INTENSITY_BANDS.map((b) => (
            <span key={b.v} className="inline-flex items-center gap-1">
              <span className="size-2.5 rounded-full border border-storm" style={{ background: `var(${b.v})` }} aria-hidden="true" />
              {b.label}
            </span>
          ))}
          <span>{t.common.kmh}</span>
        </span>
      </div>
      <p className="mt-1">{t.map.trackErrorNote}</p>
    </div>
  );
}

export function MapPanel({ storm, selected, locale, t }: Props) {
  const [tab, setTab] = useState<Tab>("track");
  const tabs: { id: Tab; label: string }[] = [
    { id: "track", label: t.map.track },
    { id: "satellite", label: t.map.satellite },
    { id: "gale", label: t.map.galeChance },
    { id: "waves", label: t.map.waves },
    { id: "wind", label: t.map.wind },
  ];
  const { data: ensemble } = useEnsemble();
  const { data: conditions } = useConditions();
  const { data: satellite } = useSatellite();
  const frames = useMemo(() => satellite?.frames ?? [], [satellite]);
  const [frameIndex, setFrameIndex] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const currentFrame = frames.length ? frames[frameIndex ?? frames.length - 1] ?? frames[frames.length - 1] : null;
  const loadedFrames = usePreloadedFrames(frames, tab === "satellite");
  const loadedIndexes = useMemo(() => frames.flatMap((f, i) => (loadedFrames[f] ? [i] : [])), [frames, loadedFrames]);
  const loadedCount = loadedIndexes.length;
  const satUrl = currentFrame ? (loadedFrames[currentFrame] ?? null) : null;

  useEffect(() => {
    if (!playing || tab !== "satellite" || loadedIndexes.length < 2) return;
    const id = setInterval(() => {
      setFrameIndex((i) => {
        const current = i ?? frames.length - 1;
        return loadedIndexes.find((idx) => idx > current) ?? loadedIndexes[0];
      });
    }, FRAME_MS);
    return () => clearInterval(id);
  }, [playing, tab, frames.length, loadedIndexes]);

  const atollValues = useMemo(() => {
    if (tab === "gale") return galeValues(ensemble, locale);
    if (tab === "waves") return waveValues(conditions, locale);
    return null;
  }, [tab, ensemble, conditions, locale]);
  const overlay: MapOverlay = tab === "wind" ? "track" : tab;

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-xl border border-line bg-surface">
      <div className="flex min-w-0 items-center justify-between gap-3 border-b border-line px-3 py-2">
        <div role="tablist" aria-label={t.map.title} className="-mx-1 inline-flex max-w-full overflow-x-auto rounded-lg bg-surface-2 p-0.5 [scrollbar-width:none]">
          {tabs.map((tb) => (
            <button
              key={tb.id}
              role="tab"
              type="button"
              aria-selected={tab === tb.id}
              onClick={() => setTab(tb.id)}
              className={`shrink-0 whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium ${tab === tb.id ? "bg-surface text-ink shadow-[0_1px_2px_rgb(0_0_0/0.12)]" : "text-ink-3 hover:text-ink"}`}
            >
              {tb.label}
            </button>
          ))}
        </div>
      </div>
      {tab === "track" && <TrackLegend t={t} />}
      {tab === "satellite" &&
        (frames.length ? (
          <SatelliteBar
            frames={frames}
            loadedCount={loadedCount}
            index={frameIndex ?? frames.length - 1}
            onIndex={setFrameIndex}
            playing={playing}
            onPlaying={setPlaying}
            locale={locale}
            t={t}
          />
        ) : (
          <p className="border-b border-line px-3 py-2 text-2xs text-ink-3">{t.map.unavailable}</p>
        ))}
      {tab === "gale" && (
        <StepLegend
          steps={GALE_STEPS}
          format={(v) => `${formatNumber(Math.round(v * 100), locale)}%`}
          note={atollValues ? t.map.galeNote.replace("{n}", formatNumber(ensemble?.members ?? 51, locale)) : t.map.unavailable}
        />
      )}
      {tab === "waves" && (
        <StepLegend steps={WAVE_STEPS_M} format={(v) => `${formatNumber(v, locale, 1)} m`} note={atollValues ? t.map.wavesNote : t.map.unavailable} />
      )}
      <div className="relative min-h-0 flex-1" role="tabpanel">
        {tab !== "wind" ? (
          <StormMap
            storm={storm}
            selected={selected}
            locale={locale}
            labels={{ now: t.common.now, kmh: t.common.kmh, unavailable: t.map.unavailable }}
            overlay={overlay}
            satUrl={satUrl}
            atollValues={atollValues}
          />
        ) : (
          <iframe className="absolute inset-0 h-full w-full" src={WINDY_SRC} title={t.map.wind} loading="lazy" />
        )}
      </div>
    </div>
  );
}
