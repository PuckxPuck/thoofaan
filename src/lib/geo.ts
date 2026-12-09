import type { TrackPoint } from "./types";

const EARTH_RADIUS_KM = 6371;
const toRad = (deg: number) => (deg * Math.PI) / 180;
const toDeg = (rad: number) => (rad * 180) / Math.PI;

export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(a));
}

export function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const y = Math.sin(toRad(lon2 - lon1)) * Math.cos(toRad(lat2));
  const x = Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) - Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lon2 - lon1));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

const COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"] as const;
export type Compass = (typeof COMPASS)[number];

export function compass(deg: number): Compass {
  return COMPASS[Math.round(deg / 22.5) % 16];
}

export type TrackSample = { time: number; lat: number; lon: number };

// Linear interpolation of the track at a fixed step, from the current position onward.
// Without forecast points there is no future track, so there is nothing to sample.
export function sampleTrack(track: TrackPoint[], stepMinutes = 60): TrackSample[] {
  if (!track.some((p) => p.kind === "forecast")) return [];
  const points = track
    .filter((p) => p.kind !== "past")
    .map((p) => ({ time: Date.parse(p.time), lat: p.lat, lon: p.lon }))
    .sort((a, b) => a.time - b.time);
  if (points.length < 2) return points;

  const step = stepMinutes * 60_000;
  const samples: TrackSample[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    for (let t = a.time; t < b.time; t += step) {
      const f = (t - a.time) / (b.time - a.time);
      samples.push({ time: t, lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f });
    }
  }
  samples.push(points[points.length - 1]);
  return samples;
}

export type Approach = { time: number; distanceKm: number };

export function closestApproach(samples: TrackSample[], lat: number, lon: number): Approach | null {
  let best: Approach | null = null;
  for (const s of samples) {
    const d = distanceKm(s.lat, s.lon, lat, lon);
    if (!best || d < best.distanceKm) best = { time: s.time, distanceKm: d };
  }
  return best;
}

// Movement over the last known interval: speed in km/h and compass heading.
export function movement(track: TrackPoint[]): { speedKmh: number; heading: Compass } | null {
  const history = track
    .filter((p) => p.kind !== "forecast")
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  if (history.length < 2) return null;
  const a = history[history.length - 2];
  const b = history[history.length - 1];
  const hours = (Date.parse(b.time) - Date.parse(a.time)) / 3_600_000;
  if (hours <= 0) return null;
  return {
    speedKmh: distanceKm(a.lat, a.lon, b.lat, b.lon) / hours,
    heading: compass(bearingDeg(a.lat, a.lon, b.lat, b.lon)),
  };
}

export const KT_TO_KMH = 1.852;

export type StormCategory = "depression" | "deepDepression" | "cyclonic" | "severe" | "verySevere" | "extremelySevere" | "superCyclonic";

// IMD classification by maximum sustained wind in knots.
export function imdCategory(windKt: number): StormCategory | null {
  if (windKt >= 120) return "superCyclonic";
  if (windKt >= 90) return "extremelySevere";
  if (windKt >= 64) return "verySevere";
  if (windKt >= 48) return "severe";
  if (windKt >= 34) return "cyclonic";
  if (windKt >= 28) return "deepDepression";
  if (windKt >= 17) return "depression";
  return null;
}

// Point a distance along a bearing; flat-earth step, accurate to well under a kilometre at these distances.
export function destination(lat: number, lon: number, bearing: number, km: number): [number, number] {
  const b = toRad(bearing);
  return [lon + (km * Math.sin(b)) / (111.32 * Math.cos(toRad(lat))), lat + (km * Math.cos(b)) / 110.574];
}
