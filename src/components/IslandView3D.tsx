"use client";

import { Play, Square } from "lucide-react";
import { AttributionControl, getVersion, LngLatBounds, Map as MapLibre, NavigationControl, setWorkerUrl, type GeoJSONSource, type MapMouseEvent } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import useSWR from "swr";
import { usePrefersDark } from "@/hooks/usePrefersDark";
import type { Dictionary } from "@/i18n";
import type { Locale } from "@/i18n/config";
import { formatNumber } from "@/lib/format";
import { STYLE_DARK, STYLE_LIGHT } from "@/lib/mapStyle";
import { createSwellLayer, SWELL_SPEED_UP, type SwellLayer } from "@/lib/seaSim/layer";
import { buildSwellDomain } from "@/lib/seaSim/wave";
import type { IslandShape } from "@/lib/types";
import { canRunWindSim } from "@/lib/windSim/lbm";
import { createWindLayer, DENSE_VAR, FIELD_VARS, type WindLayer } from "@/lib/windSim/layer";
import { buildDomain } from "@/lib/windSim/raster";
import { fill } from "./IslandWindChart";

setWorkerUrl(`/vendor/maplibre-gl-worker-${getVersion()}.mjs`);

const PITCH = 55;
const BUILDINGS_ID = "buildings";
const OUTLINE_ID = "island-outline";
const WIND_ID = "island-wind";
const SWELL_ID = "island-swell";
const METRES_PER_DEG_LAT = 110574;
const METRES_PER_DEG_LON_EQUATOR = 111320;
const MIN_CELL_M = 3;
const MAX_CELL_M = 20;
const DESKTOP_CELLS: [number, number] = [1024, 512];
const MOBILE_CELLS: [number, number] = [640, 384];
const MOBILE_MAX_WIDTH = 768;
// Swell grids keep 10 cells per wavelength, so they can outgrow the wind grid; past these the view declines.
const SWELL_DESKTOP_MAX_CELLS = 2_000_000;
const SWELL_MOBILE_MAX_CELLS = 800_000;
const REBUILD_DEG = 10;
const REBUILD_PERIOD_SHARE = 0.05;
// Dragging the hour slider would otherwise rebuild the domain on every step it passes.
const DIRECTION_SETTLE_MS = 300;
const PROBE_INTERVAL_MS = 100;
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

type Mode = "wind" | "swell";
type Run = { dirDeg: number | null; swellFromDeg: number | null; swellPeriodS: number | null; cells: [number, number]; swellMaxCells: number };
export type HourSwell = { fromDeg: number; periodS: number; heightM: number | null };
type ActiveLayer = { mode: "wind"; layer: WindLayer } | { mode: "swell"; layer: SwellLayer };
type Probe = { x: number; y: number; ratio: number };

async function fetchShape(url: string): Promise<IslandShape> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} returned ${res.status}`);
  return res.json() as Promise<IslandShape>;
}

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function angleDiff(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

function toLngLat(shape: IslandShape, [x, y]: [number, number]): [number, number] {
  const metresPerDegLon = METRES_PER_DEG_LON_EQUATOR * Math.cos((shape.lat * Math.PI) / 180);
  return [shape.lon + x / metresPerDegLon, shape.lat + y / METRES_PER_DEG_LAT];
}

function closedRing(shape: IslandShape, ring: [number, number][]): [number, number][] {
  const coords = ring.map((p) => toLngLat(shape, p));
  const [first, last] = [coords[0], coords[coords.length - 1]];
  return first[0] === last[0] && first[1] === last[1] ? coords : [...coords, first];
}

function shapeGeoJson(shape: IslandShape) {
  return {
    buildings: {
      type: "FeatureCollection" as const,
      features: shape.buildings
        .filter((b) => b.ring.length >= 3)
        .map((b) => ({ type: "Feature" as const, properties: { h: b.h }, geometry: { type: "Polygon" as const, coordinates: [closedRing(shape, b.ring)] } })),
    },
    outline: {
      type: "Feature" as const,
      properties: {},
      geometry: { type: "LineString" as const, coordinates: closedRing(shape, shape.outline) },
    },
  };
}

function useSettled<T>(value: T, delayMs: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(id);
  }, [value, delayMs]);
  return settled;
}

function subscribeMedia(listener: () => void) {
  const mq = window.matchMedia(REDUCED_MOTION);
  mq.addEventListener("change", listener);
  return () => mq.removeEventListener("change", listener);
}

function subscribeVisibility(listener: () => void) {
  document.addEventListener("visibilitychange", listener);
  return () => document.removeEventListener("visibilitychange", listener);
}

type Props = {
  slug: string;
  lat: number;
  lon: number;
  dirDeg: number | null;
  speedKmh: number | null;
  swell: HourSwell | null;
  locale: Locale;
  t: Dictionary;
};

function rerun(run: Run, dirDeg: number | null, swellFromDeg: number | null, swellPeriodS: number | null): Run | null {
  const next = { ...run };
  if (dirDeg != null && (run.dirDeg == null || angleDiff(dirDeg, run.dirDeg) > REBUILD_DEG)) next.dirDeg = dirDeg;
  if (
    swellFromDeg != null &&
    swellPeriodS != null &&
    (run.swellFromDeg == null ||
      run.swellPeriodS == null ||
      angleDiff(swellFromDeg, run.swellFromDeg) > REBUILD_DEG ||
      Math.abs(swellPeriodS / run.swellPeriodS - 1) > REBUILD_PERIOD_SHARE)
  ) {
    next.swellFromDeg = swellFromDeg;
    next.swellPeriodS = swellPeriodS;
  }
  return next.dirDeg !== run.dirDeg || next.swellFromDeg !== run.swellFromDeg || next.swellPeriodS !== run.swellPeriodS ? next : null;
}

export function IslandView3D({ slug, lat, lon, dirDeg, speedKmh, swell, locale, t }: Props) {
  const tw = t.islandWind;
  const ts = t.islandSea;
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibre | null>(null);
  const layerRef = useRef<ActiveLayer | null>(null);
  const layerDomainRef = useRef<object | null>(null);
  const [modePick, setModePick] = useState<Mode>("wind");
  const mode: Mode = modePick === "swell" && swell ? "swell" : "wind";
  const [ready, setReady] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const [run, setRun] = useState<Run | null>(null);
  const [unsupported, setUnsupported] = useState(false);
  const [probe, setProbe] = useState<Probe | null>(null);
  const [onScreen, setOnScreen] = useState(false);
  const dark = usePrefersDark();
  const reducedMotion = useSyncExternalStore(subscribeMedia, () => window.matchMedia(REDUCED_MOTION).matches, () => false);
  const pageHidden = useSyncExternalStore(subscribeVisibility, () => document.visibilityState === "hidden", () => false);
  const paused = !onScreen || pageHidden;
  const simDirDeg = useSettled(dirDeg, DIRECTION_SETTLE_MS);
  const simSwellFrom = useSettled(swell?.fromDeg ?? null, DIRECTION_SETTLE_MS);
  const simSwellPeriod = useSettled(swell?.periodS ?? null, DIRECTION_SETTLE_MS);

  const { data, error } = useSWR<IslandShape>(`/islands/${slug}.json`, fetchShape, {
    revalidateOnFocus: false,
    revalidateIfStale: false,
    revalidateOnReconnect: false,
  });
  const shape = data?.slug === slug ? data : null;

  // A run carries over when another island is picked, so switching islands keeps the simulation going.
  const running = run != null && shape != null && !contextLost;
  const rerunWith = run && running ? rerun(run, simDirDeg, simSwellFrom, simSwellPeriod) : null;
  if (rerunWith) setRun(rerunWith);

  const windDomain = useMemo(
    () =>
      run && running && shape && mode === "wind" && run.dirDeg != null
        ? buildDomain(shape, run.dirDeg, { maxCells: run.cells, minCellM: MIN_CELL_M, maxCellM: MAX_CELL_M })
        : null,
    [running, shape, run, mode],
  );
  const swellDomain = useMemo(
    () =>
      run && running && shape && mode === "swell" && run.swellFromDeg != null && run.swellPeriodS != null
        ? buildSwellDomain(shape, run.swellFromDeg, run.swellPeriodS, run.cells, run.swellMaxCells)
        : null,
    [running, shape, run, mode],
  );
  const swellTooLarge = run != null && running && mode === "swell" && run.swellPeriodS != null && swellDomain == null;
  const domain = mode === "wind" ? windDomain : swellDomain;

  const liveRef = useRef({ windDomain, swellDomain, speedKmh, paused, reducedMotion });
  useEffect(() => {
    liveRef.current = { windDomain, swellDomain, speedKmh, paused, reducedMotion };
  });

  useEffect(() => {
    if (!container.current) return;
    let map: MapLibre;
    try {
      map = new MapLibre({
        container: container.current,
        style: dark ? STYLE_DARK : STYLE_LIGHT,
        center: [lon, lat],
        zoom: 15,
        pitch: PITCH,
        attributionControl: false,
        cooperativeGestures: true,
      });
    } catch (error) {
      console.warn(error);
      // MapLibre throws here when WebGL is unavailable; this is the only place that failure is known.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setUnsupported(true);
      return;
    }
    map.addControl(new NavigationControl({ visualizePitch: true }), "top-right");
    map.addControl(new AttributionControl({ compact: true }), "bottom-right");
    // Compact attribution opens on load and covers the legend on phones.
    map.once("load", () => container.current?.querySelector(".maplibregl-compact-show")?.classList.remove("maplibregl-compact-show"));
    mapRef.current = map;
    setReady(false);

    map.on("load", () => {
      map.addSource(OUTLINE_ID, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addSource(BUILDINGS_ID, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({ id: OUTLINE_ID, type: "line", source: OUTLINE_ID, paint: { "line-color": cssVar("--ink-3"), "line-width": 1.2 } });
      map.addLayer({ id: BUILDINGS_ID, type: "fill-extrusion", source: BUILDINGS_ID, paint: {
        "fill-extrusion-color": cssVar("--ink-3"),
        "fill-extrusion-height": ["get", "h"],
        "fill-extrusion-base": 0,
        "fill-extrusion-opacity": 0.9,
      } });
      setReady(true);
    });

    let lastProbe = 0;
    const probeAt = (e: MapMouseEvent) => {
      const layer = layerRef.current?.layer;
      if (!layer) return;
      const at = performance.now();
      if (e.type === "mousemove" && at - lastProbe < PROBE_INTERVAL_MS) return;
      lastProbe = at;
      let ratio: number | null = null;
      try {
        ratio = layer.probe(e.lngLat);
      } catch (error) {
        console.warn(error);
      }
      setProbe(ratio == null ? null : { x: e.point.x, y: e.point.y, ratio });
    };
    map.on("mousemove", probeAt);
    map.on("click", probeAt);
    map.on("mouseout", () => setProbe(null));

    // MapLibre drops custom layers with the context and cannot restore them, so the run ends here.
    map.on("webglcontextlost", () => {
      layerRef.current = null;
      setContextLost(true);
      setRun(null);
      setProbe(null);
    });
    map.on("webglcontextrestored", () => {
      map.once("idle", () => setContextLost(false));
    });

    return () => {
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
    // The map is rebuilt only when the colour scheme changes; the island is applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dark]);

  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const observer = new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !shape) return;
    const geo = shapeGeoJson(shape);
    (map.getSource(BUILDINGS_ID) as GeoJSONSource | undefined)?.setData(geo.buildings);
    (map.getSource(OUTLINE_ID) as GeoJSONSource | undefined)?.setData(geo.outline);
    const [minX, minY, maxX, maxY] = shape.bounds;
    const bounds = new LngLatBounds(toLngLat(shape, [minX, minY]), toLngLat(shape, [maxX, maxY]));
    map.fitBounds(bounds, { padding: 32, pitch: PITCH, bearing: 0, duration: 0 });
  }, [ready, shape]);

  const hasDomain = domain != null;
  useEffect(() => {
    const map = mapRef.current;
    const live = liveRef.current;
    if (!map || !ready || !hasDomain || !map.style) return;
    const onUnsupported = () => {
      setUnsupported(true);
      setRun(null);
    };
    const before = map.getLayer(BUILDINGS_ID) ? BUILDINGS_ID : undefined;
    let id: string;
    if (mode === "swell") {
      if (!live.swellDomain) return;
      const layer = createSwellLayer({ id: SWELL_ID, domain: live.swellDomain, paused: live.paused, reducedMotion: live.reducedMotion, onUnsupported });
      layerRef.current = { mode, layer };
      layerDomainRef.current = live.swellDomain;
      id = SWELL_ID;
      map.addLayer(layer, before);
    } else {
      if (!live.windDomain) return;
      const layer = createWindLayer({
        id: WIND_ID,
        domain: live.windDomain,
        speedKmh: live.speedKmh,
        paused: live.paused,
        reducedMotion: live.reducedMotion,
        onUnsupported,
      });
      layerRef.current = { mode, layer };
      layerDomainRef.current = live.windDomain;
      id = WIND_ID;
      map.addLayer(layer, before);
    }
    return () => {
      layerRef.current = null;
      layerDomainRef.current = null;
      if (mapRef.current === map && map.style && map.getLayer(id)) map.removeLayer(id);
    };
  }, [ready, hasDomain, mode]);

  useEffect(() => {
    const active = layerRef.current;
    if (active?.mode === "wind" && windDomain && layerDomainRef.current !== windDomain) {
      active.layer.setDomain(windDomain);
      layerDomainRef.current = windDomain;
    }
    if (active?.mode === "swell" && swellDomain && layerDomainRef.current !== swellDomain) {
      active.layer.setDomain(swellDomain);
      layerDomainRef.current = swellDomain;
    }
  }, [windDomain, swellDomain]);

  useEffect(() => {
    const active = layerRef.current;
    if (active?.mode === "wind") active.layer.setForecast(speedKmh);
  }, [speedKmh]);

  useEffect(() => {
    layerRef.current?.layer.setPaused(paused);
  }, [paused]);

  useEffect(() => {
    layerRef.current?.layer.setReducedMotion(reducedMotion);
  }, [reducedMotion]);

  const start = () => {
    if (mode === "wind" ? dirDeg == null : swell == null) return;
    if (!canRunWindSim()) {
      setUnsupported(true);
      return;
    }
    setProbe(null);
    const phone = window.innerWidth < MOBILE_MAX_WIDTH;
    setRun({
      dirDeg,
      swellFromDeg: swell?.fromDeg ?? null,
      swellPeriodS: swell?.periodS ?? null,
      cells: phone ? MOBILE_CELLS : DESKTOP_CELLS,
      swellMaxCells: phone ? SWELL_MOBILE_MAX_CELLS : SWELL_DESKTOP_MAX_CELLS,
    });
  };

  const pickMode = (next: Mode) => {
    setModePick(next);
    setProbe(null);
  };

  const stop = () => {
    setRun(null);
    setProbe(null);
  };

  const noHourWind = mode === "wind" && (dirDeg == null || speedKmh == null);
  const canStart = ready && shape != null && !noHourWind && !contextLost;
  const cellM = domain?.cellM;
  const legend = (title: string, bands: string[], dense: string | null) => (
    <div className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-2xs text-ink-3">
      <p className="font-medium text-ink-2">{title}</p>
      <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1">
        {bands.map((band, i) => (
          <span key={band} className="inline-flex items-center gap-1">
            <span className="size-2.5 rounded-sm" style={{ background: `var(${FIELD_VARS[i]})` }} aria-hidden="true" />
            {band}
          </span>
        ))}
        {dense && (
          <span className="inline-flex items-center gap-1">
            <span className="size-2.5 rounded-sm opacity-50" style={{ background: `var(${DENSE_VAR})` }} aria-hidden="true" />
            {dense}
          </span>
        )}
      </div>
    </div>
  );
  const note = (text: string) => <p className="rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink-2">{text}</p>;

  return (
    <figure className="m-0">
      <div className="relative h-[380px] overflow-hidden rounded-xl border border-line bg-surface-2 sm:h-[480px]">
        <div ref={container} className="h-full w-full" />
        {running && probe && (mode === "swell" || speedKmh != null) && (
          <span
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-[calc(100%+10px)] whitespace-nowrap rounded-md border border-line bg-surface px-2 py-1 text-2xs font-medium text-ink tnum shadow-[0_1px_2px_rgb(0_0_0/0.12)]"
            style={{ left: probe.x, top: probe.y }}
          >
            {fill(mode === "swell" ? ts.probe : tw.probe, { n: formatNumber(probe.ratio, locale, 1) })}
          </span>
        )}
        <div className="absolute start-3 top-3 flex flex-wrap items-center gap-2">
          {swell && (
            <div role="group" aria-label={ts.mode} className="inline-flex rounded-lg border border-line bg-surface-2 p-0.5">
              {(["wind", "swell"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={mode === m}
                  onClick={() => pickMode(m)}
                  className={`rounded-md px-3 py-1 text-sm font-medium ${mode === m ? "bg-surface text-ink shadow-[0_1px_2px_rgb(0_0_0/0.12)]" : "text-ink-3 hover:text-ink"}`}
                >
                  {m === "wind" ? ts.modeWind : ts.modeSwell}
                </button>
              ))}
            </div>
          )}
          {run && (
            <button
              type="button"
              onClick={stop}
              className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-sm font-medium text-ink hover:border-ink-3"
            >
              <Square className="size-3.5 fill-current" aria-hidden="true" />
              {tw.stop}
            </button>
          )}
        </div>
        <div className="absolute bottom-3 left-3 max-w-[calc(100%-5rem)]">
          {running && mode === "wind" && speedKmh == null ? (
            note(tw.noHourWind)
          ) : swellTooLarge ? (
            note(ts.tooLarge)
          ) : running && mode === "swell" ? (
            legend(ts.legend, ts.bands, null)
          ) : running ? (
            legend(tw.fieldLegend, tw.fieldBands, tw.fieldDense)
          ) : unsupported ? (
            note(mode === "swell" ? ts.unsupported : tw.unsupported)
          ) : error ? (
            note(t.common.unavailable)
          ) : (
            <div className="flex flex-col items-start gap-2">
              {shape && noHourWind && note(tw.noHourWind)}
              <button
                type="button"
                onClick={start}
                disabled={!canStart}
                className="inline-flex items-center gap-2 rounded-full bg-ink px-3 py-1.5 text-sm font-medium text-bg disabled:opacity-40"
              >
                <Play className="size-4 fill-current" aria-hidden="true" />
                {!shape ? tw.loading : mode === "swell" ? ts.run : tw.run}
              </button>
            </div>
          )}
        </div>
      </div>
      <figcaption className="mt-2 space-y-1 text-2xs text-ink-3">
        {mode === "swell" ? (
          <p>
            {ts.viewCaption}
            {swellDomain && (
              <>
                {" "}
                {fill(ts.details, {
                  period: formatNumber(swellDomain.wave.periodS, locale, 1),
                  length: formatNumber(swellDomain.wave.lengthM, locale, 0),
                  cell: formatNumber(swellDomain.cellM, locale, 1),
                  unit: t.common.m,
                  speed: formatNumber(SWELL_SPEED_UP, locale),
                })}
              </>
            )}
          </p>
        ) : (
          <p>
            {tw.caption}
            {cellM != null && <> {fill(tw.cell, { n: formatNumber(cellM, locale, cellM < 10 ? 1 : 0), unit: t.common.m })}</>}
          </p>
        )}
        <p>{tw.attribution}</p>
      </figcaption>
    </figure>
  );
}
