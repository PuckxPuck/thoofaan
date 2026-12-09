"use client";

import { AttributionControl, getVersion, LngLatBounds, Map as MapLibre, NavigationControl, setWorkerUrl, type GeoJSONSource, type ImageSource } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import { usePrefersDark } from "@/hooks/usePrefersDark";
import type { Locale } from "@/i18n/config";
import { ATOLLS, type AtollCode } from "@/lib/atolls";
import { formatWeekday, formatTime, formatNumber } from "@/lib/format";
import { KT_TO_KMH } from "@/lib/geo";
import { STYLE_DARK, STYLE_LIGHT } from "@/lib/mapStyle";
import { SAT_CORNERS } from "@/lib/satellite";
import { trackCone } from "@/lib/cone";
import { windSwaths } from "@/lib/swath";
import type { StormPayload } from "@/lib/types";
import { windBand } from "./ApproachStrip";

setWorkerUrl(`/vendor/maplibre-gl-worker-${getVersion()}.mjs`);

export type MapOverlay = "track" | "satellite" | "gale" | "waves";
export type AtollValues = Partial<Record<AtollCode, { text: string; level: number }>>;

type Props = {
  storm: StormPayload | undefined;
  selected: AtollCode;
  locale: Locale;
  labels: { now: string; kmh: string; unavailable: string };
  overlay: MapOverlay;
  satUrl: string | null;
  atollValues: AtollValues | null;
};

const BLANK_IMAGE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

const BAND_VARS = ["--wind-1", "--wind-1", "--wind-2", "--wind-3", "--wind-4"];

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}


function stormGeoJson(storm: StormPayload | undefined, locale: Locale, labels: { now: string; kmh: string }) {
  const track = storm?.track ?? [];
  const toCoord = (p: { lon: number; lat: number }) => [p.lon, p.lat];
  const kmh = (kt: number | null) => (kt == null ? null : kt * KT_TO_KMH);
  const pointLabel = (time: string, wind: number | null, isNow: boolean) => {
    const when = isNow ? labels.now : `${formatWeekday(time, locale)} ${formatTime(time, locale)}`;
    return wind == null ? when : `${when}\n${formatNumber(Math.round(wind / 5) * 5, locale)} ${labels.kmh}`;
  };
  const past = track.filter((p) => p.kind !== "forecast");
  const future = track.filter((p) => p.kind !== "past");
  return {
    past: { type: "Feature" as const, properties: {}, geometry: { type: "LineString" as const, coordinates: past.map(toCoord) } },
    forecast: { type: "Feature" as const, properties: {}, geometry: { type: "LineString" as const, coordinates: future.map(toCoord) } },
    points: {
      type: "FeatureCollection" as const,
      features: track
        .filter((p) => p.kind === "forecast")
        .map((p, i) => {
          const wind = kmh(p.windKt);
          return {
            type: "Feature" as const,
            properties: { band: wind == null ? 0 : windBand(wind), label: pointLabel(p.time, wind, false), order: i },
            geometry: { type: "Point" as const, coordinates: toCoord(p) },
          };
        }),
    },
    current: {
      type: "FeatureCollection" as const,
      features: storm?.current
        ? [
            {
              type: "Feature" as const,
              properties: { label: pointLabel(storm.current.time, kmh(storm.current.windKt), true) },
              geometry: { type: "Point" as const, coordinates: toCoord(storm.current) },
            },
          ]
        : [],
    },
    cone: windSwaths(storm?.windRadii ?? []),
    uncertainty: trackCone(track),
  };
}

function atollGeoJson(selected: AtollCode, values: AtollValues | null) {
  return {
    type: "FeatureCollection" as const,
    features: ATOLLS.map((a) => ({
      type: "Feature" as const,
      properties: {
        name: values?.[a.code] ? `${a.name}  ${values[a.code]!.text}` : a.name,
        selected: a.code === selected ? 1 : 0,
        level: values?.[a.code]?.level ?? -1,
      },
      geometry: { type: "Point" as const, coordinates: [a.lon, a.lat] },
    })),
  };
}

function fitMaldives(map: MapLibre, storm: StormPayload | undefined) {
  const bounds = new LngLatBounds();
  ATOLLS.forEach((a) => bounds.extend([a.lon, a.lat]));
  if (storm?.current) bounds.extend([storm.current.lon, storm.current.lat]);
  map.fitBounds(bounds, { padding: { top: 30, bottom: 40, left: 30, right: 50 }, duration: 0, maxZoom: 6 });
}

export function StormMap({ storm, selected, locale, labels, overlay, satUrl, atollValues }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibre | null>(null);
  const fitted = useRef(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const dark = usePrefersDark();
  const { now: nowLabel, kmh: kmhLabel } = labels;

  useEffect(() => {
    if (!container.current) return;
    let map: MapLibre;
    try {
      map = new MapLibre({
        container: container.current,
        style: dark ? STYLE_DARK : STYLE_LIGHT,
        center: [74.5, 3.5],
        zoom: 4.4,
        attributionControl: false,
        cooperativeGestures: true,
      });
    } catch (error) {
      console.warn(error);
      // MapLibre throws here when WebGL is unavailable; this is the only place that failure is known.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setFailed(true);
      return;
    }
    map.addControl(new NavigationControl({ showCompass: false }), "top-right");
    map.addControl(new AttributionControl({ compact: true }), "bottom-right");
    // Compact attribution opens on load and covers the legend on phones.
    map.once("load", () => container.current?.querySelector(".maplibregl-compact-show")?.classList.remove("maplibregl-compact-show"));
    mapRef.current = map;
    fitted.current = false;
    setReady(false);

    map.on("load", () => {
      const storm = cssVar("--storm");
      const ink = cssVar("--ink");
      const ink2 = cssVar("--ink-2");
      const ink3 = cssVar("--ink-3");
      const surface = cssVar("--surface");
      const bandColor = ["match", ["get", "band"], ...BAND_VARS.flatMap((v, i) => [i, cssVar(v)]), cssVar("--wind-1")] as unknown as string;

      map.addSource("uncertainty", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addSource("cone", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addSource("past", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addSource("forecast", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addSource("points", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addSource("current", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addSource("atolls", { type: "geojson", data: atollGeoJson(selected, atollValues) });
      map.addSource("sat", { type: "image", url: satUrl ?? BLANK_IMAGE, coordinates: SAT_CORNERS });
      map.addLayer({ id: "sat", type: "raster", source: "sat", layout: { visibility: "none" }, paint: { "raster-opacity": 0.9, "raster-fade-duration": 0 } });

      map.addLayer({ id: "uncertainty-line", type: "line", source: "uncertainty", paint: { "line-color": ink2, "line-width": 1.5, "line-dasharray": [0.5, 2.5] }, layout: { "line-cap": "round", "line-join": "round" } });
      map.addLayer({ id: "cone-fill", type: "fill", source: "cone", paint: {
        "fill-color": ["match", ["get", "threshold"], 64, cssVar("--wind-4"), 50, cssVar("--wind-3"), cssVar("--wind-2")] as unknown as string,
        "fill-opacity": ["match", ["get", "threshold"], 64, 0.32, 50, 0.22, 0.14],
      } });
      map.addLayer({ id: "cone-line", type: "line", source: "cone", filter: ["==", ["get", "threshold"], 34], paint: { "line-color": cssVar("--wind-2"), "line-width": 1, "line-dasharray": [2, 2], "line-opacity": 0.7 } });
      map.addLayer({ id: "past-line", type: "line", source: "past", paint: { "line-color": storm, "line-width": 2.5 }, layout: { "line-cap": "round" } });
      map.addLayer({ id: "forecast-line", type: "line", source: "forecast", paint: { "line-color": storm, "line-width": 2, "line-dasharray": [1.5, 1.5] } });
      map.addLayer({ id: "atoll-dots", type: "circle", source: "atolls", paint: {
        "circle-radius": ["case", [">=", ["get", "level"], 0], 6, ["==", ["get", "selected"], 1], 5, 2.5],
        "circle-color": ["case",
          [">=", ["get", "level"], 1], ["match", ["get", "level"], ...BAND_VARS.flatMap((v, i) => [i, cssVar(v)]), cssVar("--wind-4")],
          ["==", ["get", "selected"], 1], ink,
          ink3,
        ] as unknown as string,
        "circle-stroke-color": ["case", ["==", ["get", "selected"], 1], ink, surface] as unknown as string,
        "circle-stroke-width": ["case", ["==", ["get", "selected"], 1], 2, [">=", ["get", "level"], 0], 1, 0],
      } });
      map.addLayer({ id: "atoll-labels", type: "symbol", source: "atolls", layout: {
        "text-field": ["get", "name"],
        "text-size": ["case", ["==", ["get", "selected"], 1], 13, 10],
        "text-offset": [0.7, 0],
        "text-anchor": "left",
        "text-font": ["case", ["==", ["get", "selected"], 1], ["literal", ["Noto Sans Bold"]], ["literal", ["Noto Sans Regular"]]],
        "symbol-sort-key": ["case", ["==", ["get", "selected"], 1], 0, 1],
        "text-optional": true,
      }, paint: {
        "text-color": ["case", ["==", ["get", "selected"], 1], ink, ink3],
        "text-halo-color": surface,
        "text-halo-width": 1.5,
      } });
      map.addLayer({ id: "forecast-points", type: "circle", source: "points", paint: {
        "circle-radius": ["interpolate", ["linear"], ["get", "band"], 0, 4, 4, 7],
        "circle-color": bandColor,
        "circle-stroke-color": storm,
        "circle-stroke-width": 1.5,
      } });
      map.addLayer({ id: "forecast-labels", type: "symbol", source: "points", layout: {
        "text-field": ["get", "label"],
        "text-size": 11,
        "text-font": ["Noto Sans Regular"],
        "text-anchor": "top",
        "text-offset": [0, 0.9],
        "text-line-height": 1.15,
        "symbol-sort-key": ["get", "order"],
      }, paint: { "text-color": ink, "text-halo-color": surface, "text-halo-width": 1.5 } });
      map.addLayer({ id: "current-halo", type: "circle", source: "current", paint: { "circle-radius": 16, "circle-color": storm, "circle-opacity": 0.18 } });
      map.addLayer({ id: "current-dot", type: "circle", source: "current", paint: { "circle-radius": 7, "circle-color": storm, "circle-stroke-color": surface, "circle-stroke-width": 2 } });
      map.addLayer({ id: "current-label", type: "symbol", source: "current", layout: {
        "text-field": ["get", "label"],
        "text-size": 12,
        "text-font": ["Noto Sans Bold"],
        "text-anchor": "bottom",
        "text-offset": [0, -1.4],
        "text-line-height": 1.15,
        "text-allow-overlap": true,
      }, paint: { "text-color": storm, "text-halo-color": surface, "text-halo-width": 2 } });
      setReady(true);
    });

    return () => {
      map.remove();
      mapRef.current = null;
    };
    // The map is rebuilt only when the colour scheme changes; data updates go through setData below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dark]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    {
      const data = stormGeoJson(storm, locale, { now: nowLabel, kmh: kmhLabel });
      (map.getSource("uncertainty") as GeoJSONSource | undefined)?.setData(data.uncertainty);
      (map.getSource("cone") as GeoJSONSource | undefined)?.setData(data.cone);
      (map.getSource("past") as GeoJSONSource | undefined)?.setData(data.past);
      (map.getSource("forecast") as GeoJSONSource | undefined)?.setData(data.forecast);
      (map.getSource("points") as GeoJSONSource | undefined)?.setData(data.points);
      (map.getSource("current") as GeoJSONSource | undefined)?.setData(data.current);

      if (fitted.current && storm?.current) return;
      fitted.current = Boolean(storm?.current);
      fitMaldives(map, storm);
    }
  }, [storm, selected, ready, locale, nowLabel, kmhLabel]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const frame = requestAnimationFrame(() => {
      map.resize();
      fitMaldives(map, storm);
    });
    return () => cancelAnimationFrame(frame);
    // Only a view switch refits; storm updates keep the user's pan and zoom.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overlay, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    (map.getSource("atolls") as GeoJSONSource | undefined)?.setData(atollGeoJson(selected, atollValues));
  }, [selected, atollValues, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const showSat = overlay === "satellite" && satUrl != null;
    map.setLayoutProperty("sat", "visibility", showSat ? "visible" : "none");
    const showingValues = overlay === "gale" || overlay === "waves";
    map.setLayoutProperty("forecast-labels", "visibility", showingValues ? "none" : "visible");
    map.setLayoutProperty("atoll-labels", "text-size", showingValues ? 12 : ["case", ["==", ["get", "selected"], 1], 13, 10]);
    if (showSat) (map.getSource("sat") as ImageSource | undefined)?.updateImage({ url: satUrl, coordinates: SAT_CORNERS });
  }, [overlay, satUrl, ready]);

  if (failed) return <p className="px-3 py-6 text-sm text-ink-3">{labels.unavailable}</p>;
  return <div ref={container} className="h-full w-full" />;
}
