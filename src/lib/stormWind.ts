import { bearingDeg, distanceKm, KT_TO_KMH } from "./geo";
import { radiusBlended } from "./swath";
import type { StormPayload, StormWindHour, TrackPoint, WindRadius } from "./types";

// Storm wind at one place, rebuilt from the JTWC forecast intensity and wind radii, because global
// models under-resolve a cyclone's core. The radial profile passes through (Rmax, Vmax) and the
// 64/50/34 kt radii toward the place, with a power law between them (linear in log-log).

type Quadrants = WindRadius["quadrantsKm"];
type Threshold = WindRadius["thresholdKt"];
type CentreFrame = { ms: number; lat: number; lon: number; vmaxKt: number };
type RadiiFrame = { ms: number; radii: Record<Threshold, Quadrants> };
type ProfilePoint = { r: number; v: number };

// Outward order: each known point must have a larger radius and a lower wind than the one before.
const THRESHOLDS: Threshold[] = [64, 50, 34];
const ZERO: Quadrants = { ne: 0, se: 0, sw: 0, nw: 0 };
const KT_TO_MS = 0.514444;
// WMO tropical cyclone wind averaging guidelines (Harper et al. 2010), at-sea exposure:
// 1-minute sustained to 10-minute mean, and the gust factor on the 10-minute mean.
const ONE_MIN_TO_TEN_MIN = 0.93;
const GUST_FACTOR = 1.25;
const INFLOW_DEG = 20;
const OUTER_DECAY_EXPONENT = -0.6;
const RMAX_CAP_FRACTION = 0.8;
const RMAX_FLOOR_KM = 8;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const round1 = (x: number) => Math.round(x * 10) / 10;
const normaliseDeg = (deg: number) => ((deg % 360) + 360) % 360;

function bracket<T extends { ms: number }>(frames: T[], ms: number): [T, T, number] | null {
  if (!frames.length || ms < frames[0].ms || ms > frames[frames.length - 1].ms) return null;
  for (let i = 0; i < frames.length - 1; i++) {
    const a = frames[i];
    const b = frames[i + 1];
    if (ms <= b.ms) return [a, b, b.ms > a.ms ? (ms - a.ms) / (b.ms - a.ms) : 0];
  }
  return [frames[0], frames[0], 0];
}

// When IMD supplies the current fix its wind is a different averaging period and its position is not
// JTWC's, so the model starts at the JTWC forecast points instead.
function centreFrames(track: TrackPoint[], currentFromJtwc: boolean): CentreFrame[] {
  if (!track.some((p) => p.kind === "forecast")) return [];
  return track
    .filter((p) => (p.kind === "forecast" || (p.kind === "current" && currentFromJtwc)) && p.windKt != null)
    .map((p) => ({ ms: Date.parse(p.time), lat: p.lat, lon: p.lon, vmaxKt: p.windKt! }))
    .sort((a, b) => a.ms - b.ms);
}

// A threshold absent at a forecast time counts as zero there, so it fades in or out between times.
function radiiFrames(windRadii: WindRadius[]): RadiiFrame[] {
  const times = [...new Set(windRadii.map((r) => r.time))].sort((a, b) => Date.parse(a) - Date.parse(b));
  return times.map((time) => {
    const at = (threshold: Threshold) => windRadii.find((r) => r.time === time && r.thresholdKt === threshold)?.quadrantsKm ?? ZERO;
    return { ms: Date.parse(time), radii: { 64: at(64), 50: at(50), 34: at(34) } };
  });
}

// Rmax from Willoughby and Rahn (2004), kept inside the smallest known radius.
function profile(vmaxKt: number, absLat: number, radiiKm: Record<Threshold, number>): ProfilePoint[] | null {
  const known: ProfilePoint[] = [];
  for (const threshold of THRESHOLDS) {
    const r = radiiKm[threshold];
    const last = known[known.length - 1];
    if (r > 0 && threshold < vmaxKt && (!last || r > last.r)) known.push({ r, v: threshold });
  }
  if (!known.length) return null;
  const willoughbyRahn = 46.4 * Math.exp(-0.0155 * vmaxKt * KT_TO_MS + 0.0169 * absLat);
  const rmax = Math.max(RMAX_FLOOR_KM, Math.min(willoughbyRahn, RMAX_CAP_FRACTION * known[0].r));
  const outer = known.filter((p) => p.r > rmax);
  return outer.length ? [{ r: rmax, v: vmaxKt }, ...outer] : null;
}

function speedAt(points: ProfilePoint[], r: number): number {
  const inner = points[0];
  if (r <= inner.r) return (inner.v * r) / inner.r;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (r <= b.r) return a.v * (r / a.r) ** (Math.log(b.v / a.v) / Math.log(b.r / a.r));
  }
  const last = points[points.length - 1];
  return last.v * (r / last.r) ** OUTER_DECAY_EXPONENT;
}

function windAt(centres: CentreFrame[], radii: RadiiFrame[], lat: number, lon: number, ms: number): StormWindHour | null {
  const c = bracket(centres, ms);
  const q = bracket(radii, ms);
  if (!c || !q) return null;

  const [c0, c1, tc] = c;
  const cLat = lerp(c0.lat, c1.lat, tc);
  const cLon = lerp(c0.lon, c1.lon, tc);
  // The direction rule below is Northern Hemisphere only.
  if (cLat < 0) return null;
  const bearing = bearingDeg(cLat, cLon, lat, lon);
  const [q0, q1, tq] = q;
  const toward = (threshold: Threshold) => lerp(radiusBlended(q0.radii[threshold], bearing), radiusBlended(q1.radii[threshold], bearing), tq);

  const points = profile(lerp(c0.vmaxKt, c1.vmaxKt, tc), Math.abs(cLat), { 64: toward(64), 50: toward(50), 34: toward(34) });
  if (!points) return null;

  const distance = distanceKm(cLat, cLon, lat, lon);
  const speedKmh = speedAt(points, distance) * ONE_MIN_TO_TEN_MIN * KT_TO_KMH;
  // Northern Hemisphere: counter-clockwise flow, turned inward by the inflow angle.
  const towardDeg = bearing - 90 - INFLOW_DEG;
  return {
    time: new Date(ms).toISOString(),
    speedKmh: round1(speedKmh),
    gustKmh: round1(speedKmh * GUST_FACTOR),
    dirDeg: Math.round(normaliseDeg(towardDeg + 180)) % 360,
    distanceKm: round1(distance),
  };
}

// Hours on the step grid between fromMs and toMs, inside the forecast window only.
export function stormWindSeries(storm: StormPayload, lat: number, lon: number, fromMs: number, toMs: number, stepMinutes = 60): StormWindHour[] {
  const centres = centreFrames(storm.track, storm.current?.source === "JTWC");
  const radii = radiiFrames(storm.windRadii);
  if (centres.length < 2 || !radii.length) return [];

  const step = stepMinutes * 60_000;
  const hours: StormWindHour[] = [];
  for (let ms = Math.ceil(fromMs / step) * step; ms <= toMs; ms += step) {
    const hour = windAt(centres, radii, lat, lon, ms);
    if (hour) hours.push(hour);
  }
  return hours;
}
