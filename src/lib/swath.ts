import type { WindRadius } from "./types";

// Builds the area swept by winds of one strength along the forecast track. JTWC gives quadrant
// radii only every 12 hours, so position and radii are interpolated hourly and the outline is
// traced along the left and right edges of the storm. Caps use the same support function as the
// edges, a smooth hull of the quadrant shape, so they meet the edges without corners or spikes.

type Quadrants = WindRadius["quadrantsKm"];
type Sample = { lat: number; lon: number; q: Quadrants };

const KM_PER_DEG_LAT = 110.574;
const HOUR_MS = 3_600_000;
const CAP_STEP_DEG = 10;
const ZERO: Quadrants = { ne: 0, se: 0, sw: 0, nw: 0 };

const kmPerDegLon = (lat: number) => 111.32 * Math.cos((lat * Math.PI) / 180);

function offset(s: Sample, bearingDeg: number, km: number): [number, number] {
  const b = (bearingDeg * Math.PI) / 180;
  return [s.lon + (km * Math.sin(b)) / kmPerDegLon(s.lat), s.lat + (km * Math.cos(b)) / KM_PER_DEG_LAT];
}

function radiusAt(q: Quadrants, bearingDeg: number): number {
  const b = ((bearingDeg % 360) + 360) % 360;
  return [q.ne, q.se, q.sw, q.nw][Math.min(3, Math.floor(b / 90))];
}

// Radius toward a bearing, blended linearly between quadrant centres (45, 135, 225, 315 degrees),
// so a point whose bearing crosses a quadrant edge sees no jump.
export function radiusBlended(q: Quadrants, bearingDeg: number): number {
  const centres = [q.ne, q.se, q.sw, q.nw];
  const offset = (((bearingDeg - 45) % 360) + 360) % 360;
  const i = Math.floor(offset / 90);
  const f = (offset - i * 90) / 90;
  return centres[i] * (1 - f) + centres[(i + 1) % 4] * f;
}

// How far the wind field reaches in one direction: the support function of the quadrant shape.
// It changes smoothly as the direction turns, so the swath edge has no steps where quadrants meet.
const SUPPORT_STEP_DEG = 5;
function reach(q: Quadrants, directionDeg: number): number {
  let best = 0;
  for (let b = 0; b < 360; b += SUPPORT_STEP_DEG) {
    best = Math.max(best, radiusAt(q, b) * Math.cos(((b - directionDeg) * Math.PI) / 180));
  }
  return best;
}

function bearing(a: Sample, b: Sample): number {
  const dx = (b.lon - a.lon) * kmPerDegLon((a.lat + b.lat) / 2);
  const dy = (b.lat - a.lat) * KM_PER_DEG_LAT;
  return ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function hourlySamples(radii: WindRadius[], threshold: WindRadius["thresholdKt"], allTimes: WindRadius[]): Sample[] {
  // Every forecast time with any radius, so a threshold that is absent at a time counts as zero there.
  const times = [...new Map(allTimes.map((r) => [r.time, r])).values()].sort((a, b) => a.time.localeCompare(b.time));
  const keyframes = times.map((t) => ({
    ms: Date.parse(t.time),
    lat: t.lat,
    lon: t.lon,
    q: radii.find((r) => r.time === t.time && r.thresholdKt === threshold)?.quadrantsKm ?? ZERO,
  }));
  const samples: Sample[] = [];
  for (let i = 0; i < keyframes.length - 1; i++) {
    const a = keyframes[i];
    const b = keyframes[i + 1];
    const steps = Math.max(1, Math.round((b.ms - a.ms) / HOUR_MS));
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      samples.push({
        lat: lerp(a.lat, b.lat, t),
        lon: lerp(a.lon, b.lon, t),
        q: { ne: lerp(a.q.ne, b.q.ne, t), se: lerp(a.q.se, b.q.se, t), sw: lerp(a.q.sw, b.q.sw, t), nw: lerp(a.q.nw, b.q.nw, t) },
      });
    }
  }
  const last = keyframes.at(-1);
  if (last) samples.push({ lat: last.lat, lon: last.lon, q: last.q });
  return samples;
}

const hasWind = (q: Quadrants) => q.ne + q.se + q.sw + q.nw > 0;

// Splits samples into runs where this wind strength exists, so a storm that weakens and
// re-strengthens draws two swaths instead of one joined across the gap.
function runs(samples: Sample[]): Sample[][] {
  const out: Sample[][] = [];
  let current: Sample[] = [];
  for (const s of samples) {
    if (hasWind(s.q)) current.push(s);
    else if (current.length) {
      out.push(current);
      current = [];
    }
  }
  if (current.length) out.push(current);
  return out;
}

function outline(run: Sample[]): number[][] {
  if (run.length === 1) {
    const s = run[0];
    const ring: number[][] = [];
    for (let b = 0; b <= 360; b += CAP_STEP_DEG) ring.push(offset(s, b, reach(s.q, b)));
    return ring;
  }
  const headings = run.map((s, i) => bearing(i === run.length - 1 ? run[i - 1] : s, i === run.length - 1 ? s : run[i + 1]));
  const left = run.map((s, i) => offset(s, headings[i] - 90, reach(s.q, headings[i] - 90)));
  const right = run.map((s, i) => offset(s, headings[i] + 90, reach(s.q, headings[i] + 90)));

  const end = run.at(-1)!;
  const endHeading = headings.at(-1)!;
  const frontCap: number[][] = [];
  for (let d = 90; d >= -90; d -= CAP_STEP_DEG) frontCap.push(offset(end, endHeading + d, reach(end.q, endHeading + d)));

  const start = run[0];
  const startHeading = headings[0];
  const backCap: number[][] = [];
  for (let d = -90; d >= -270; d -= CAP_STEP_DEG) backCap.push(offset(start, startHeading + d, reach(start.q, startHeading + d)));

  const ring = [...right, ...frontCap, ...left.reverse(), ...backCap];
  ring.push(ring[0]);
  return ring;
}

export function windSwaths(radii: WindRadius[]) {
  const thresholds: WindRadius["thresholdKt"][] = [34, 50, 64];
  return {
    type: "FeatureCollection" as const,
    features: thresholds.flatMap((threshold) =>
      runs(hourlySamples(radii, threshold, radii)).map((run) => ({
        type: "Feature" as const,
        properties: { threshold },
        geometry: { type: "Polygon" as const, coordinates: [outline(run)] },
      })),
    ),
  };
}
