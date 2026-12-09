import { bearingDeg, destination, distanceKm, sampleTrack } from "./geo";
import type { TrackPoint } from "./types";

// The forecast track widened by the typical track error at each lead time (km). Source: IMD average
// official track forecast error 2020 to 2024, as reported by the Ministry of Earth Sciences to
// Parliament, March 2026. The cone stops at the last published lead time rather than extrapolating.
const TRACK_ERROR_KM: [hours: number, km: number][] = [
  [0, 0],
  [24, 72],
  [48, 111],
  [72, 154],
  [96, 183],
];
const MAX_LEAD_HOURS = TRACK_ERROR_KM[TRACK_ERROR_KM.length - 1][0];
const HOUR_MS = 3_600_000;
const CAP_STEP_DEG = 10;
// At -1 the tangent point swings to the back of the circle and the envelope pinches onto the track
// wherever the error grows faster than the centre moves (a slow or stalled storm).
const MIN_TANGENT_RATIO = -0.7;

function errorKm(leadHours: number): number {
  for (let i = 1; i < TRACK_ERROR_KM.length; i++) {
    const [h1, r1] = TRACK_ERROR_KM[i];
    if (leadHours <= h1) {
      const [h0, r0] = TRACK_ERROR_KM[i - 1];
      return r0 + ((r1 - r0) * (leadHours - h0)) / (h1 - h0);
    }
  }
  return TRACK_ERROR_KM[TRACK_ERROR_KM.length - 1][1];
}

const EMPTY = { type: "FeatureCollection" as const, features: [] };

export function trackCone(track: TrackPoint[]) {
  const samples = sampleTrack(track);
  if (samples.length < 2) return EMPTY;
  const start = samples[0].time;
  const run = samples.filter((s) => s.time - start <= MAX_LEAD_HOURS * HOUR_MS);
  if (run.length < 2) return EMPTY;

  const radii = run.map((s) => errorKm((s.time - start) / HOUR_MS));
  // Envelope of growing circles: the tangent point sits behind the perpendicular by an angle set by
  // how fast the circle grows compared with how fast its centre moves.
  const sides = run.map((s, i) => {
    const a = run[Math.max(0, i - 1)];
    const b = run[Math.min(run.length - 1, i + 1)];
    const heading = bearingDeg(a.lat, a.lon, b.lat, b.lon);
    const speed = distanceKm(a.lat, a.lon, b.lat, b.lon);
    const growth = radii[Math.min(run.length - 1, i + 1)] - radii[Math.max(0, i - 1)];
    const ratio = speed > 0 ? Math.max(MIN_TANGENT_RATIO, Math.min(1, -growth / speed)) : MIN_TANGENT_RATIO;
    const angle = (Math.acos(ratio) * 180) / Math.PI;
    return { heading, angle };
  });

  const right = run.map((s, i) => destination(s.lat, s.lon, sides[i].heading + sides[i].angle, radii[i]));
  const left = run.map((s, i) => destination(s.lat, s.lon, sides[i].heading - sides[i].angle, radii[i]));
  const last = run[run.length - 1];
  const { heading, angle } = sides[sides.length - 1];
  const cap: [number, number][] = [];
  for (let b = heading + angle; b > heading - angle; b -= CAP_STEP_DEG) {
    cap.push(destination(last.lat, last.lon, b, radii[radii.length - 1]));
  }

  const ring = [[run[0].lon, run[0].lat] as [number, number], ...right.slice(1), ...cap, ...left.slice(1).reverse()];
  ring.push(ring[0]);
  return {
    type: "FeatureCollection" as const,
    features: [{ type: "Feature" as const, properties: {}, geometry: { type: "Polygon" as const, coordinates: [ring] } }],
  };
}
