// Sanity check for the storm wind model: npx tsx scripts/check-storm-wind.ts
import { KT_TO_KMH } from "../src/lib/geo";
import { stormWindSeries } from "../src/lib/stormWind";
import type { StormPayload, WindRadius } from "../src/lib/types";

const START = Date.parse("2026-12-09T00:00:00Z");
const HOUR_MS = 3_600_000;
const LAT = 3;
const LON = 75;
const KM_PER_DEG_LAT = 110.574;
const kmPerDegLon = 111.32 * Math.cos((LAT * Math.PI) / 180);
// Moving west at about 15 km/h.
const LON_12H = LON - (15 * 12) / kmPerDegLon;
const DISTANCES_KM = [30, 40, 100, 200, 300];

function syntheticStorm(windKt: number): StormPayload {
  const t0 = new Date(START).toISOString();
  const t1 = new Date(START + 12 * HOUR_MS).toISOString();
  const all = (km: number) => ({ ne: km, se: km, sw: km, nw: km });
  const radii = (time: string, lon: number): WindRadius[] => [
    { time, lat: LAT, lon, thresholdKt: 34, quadrantsKm: all(200) },
    { time, lat: LAT, lon, thresholdKt: 50, quadrantsKm: all(100) },
    { time, lat: LAT, lon, thresholdKt: 64, quadrantsKm: all(40) },
  ];
  const current = { time: t0, lat: LAT, lon: LON, windKt, pressure: null, kind: "current" as const };
  return {
    ok: true,
    name: "Synthetic",
    officialCategory: null,
    current: { ...current, source: "JTWC" },
    track: [current, { time: t1, lat: LAT, lon: LON_12H, windKt, pressure: null, kind: "forecast" }],
    windRadii: [...radii(t0, LON), ...radii(t1, LON_12H)],
    motion: null,
    sources: [],
    fetchedAt: t0,
  };
}

function report(windKt: number) {
  const storm = syntheticStorm(windKt);
  console.log(`\nVmax ${windKt} kt (1-minute). Expect ${(34 * 0.93).toFixed(1)} kt at 200 km; east of centre FROM about 160-200.`);
  console.log("side   km   10-min kt   gust kt   from deg   dist km");
  for (const side of ["east", "north"] as const) {
    for (const km of DISTANCES_KM) {
      const lat = side === "north" ? LAT + km / KM_PER_DEG_LAT : LAT;
      const lon = side === "east" ? LON + km / kmPerDegLon : LON;
      const [hour] = stormWindSeries(storm, lat, lon, START, START);
      if (!hour) {
        console.log(`${side.padEnd(5)} ${String(km).padStart(4)}   no wind`);
        continue;
      }
      console.log(
        [
          side.padEnd(5),
          String(km).padStart(4),
          (hour.speedKmh / KT_TO_KMH).toFixed(1).padStart(10),
          ((hour.gustKmh ?? 0) / KT_TO_KMH).toFixed(1).padStart(9),
          String(hour.dirDeg).padStart(10),
          hour.distanceKm.toFixed(1).padStart(9),
        ].join(" "),
      );
    }
  }
}

report(60);
// An IMD current fix is not a model frame, so the series starts at the first JTWC forecast point.
const imdNow = syntheticStorm(60);
imdNow.current = { ...imdNow.track[0], source: "IMD" };
console.log(`\nIMD current: hours before the first forecast point: ${stormWindSeries(imdNow, LAT, LON + 1, START, START + 11 * HOUR_MS).length} (expect 0)`);
const south = syntheticStorm(60);
south.track = south.track.map((p) => ({ ...p, lat: -LAT }));
console.log(`South of the equator: ${stormWindSeries(south, -LAT, LON + 1, START, START + 12 * HOUR_MS).length} hours (expect 0)`);
// 90 kt also exercises the R64 segment, which a 60 kt storm drops (64 kt cannot exceed Vmax).
report(90);
