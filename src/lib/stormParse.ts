// Pure parsers for the upstream storm feeds, kept apart from the route so they can be tested
// against saved samples. Nothing here fetches.
import { KT_TO_KMH } from "./geo";
import type { StormPayload, TrackPoint, WindRadius } from "./types";

const NM_TO_KM = 1.852;
const RADIUS_THRESHOLDS_KT = [34, 50, 64] as const;

// ---- IMD (RSMC New Delhi) via the WMO Severe Weather Information Centre ----

export type WmoInforce = { fields: string[]; inforce: (string | null)[][] };
export type WmoFix = { analysis_time: string; intensity: string | null; lat: string; lng: string; pressure: string | null; max_wind_speed: string | null };
export type WmoTc = { track: WmoFix[] };
export type ImdFixes = { fixes: TrackPoint[]; category: string | null; issued: string | null };

// "2026-12-08 18:00:00" (UTC) -> ISO string.
export const wmoTime = (s: string) => new Date(s.replace(" ", "T") + "Z").toISOString();
const num = (s: string | null | undefined) => (s == null || s === "" ? null : Number(s));

// The WMO system id of the named storm in the in-force list, or null if it is not listed.
export function findWmoSysId(inforce: WmoInforce, stormName: string): string | null {
  const nameIdx = inforce.fields.indexOf("name");
  const sysIdx = inforce.fields.indexOf("sysid");
  if (nameIdx < 0 || sysIdx < 0) return null;
  const row = inforce.inforce.find((r) => r[nameIdx]?.toUpperCase() === stormName.toUpperCase());
  return row?.[sysIdx] ?? null;
}

export function parseWmoTrack(tc: WmoTc): ImdFixes | null {
  if (!tc?.track?.length) return null;
  const fixes: TrackPoint[] = tc.track.map((f) => ({
    time: wmoTime(f.analysis_time),
    lat: Number(f.lat),
    lon: Number(f.lng),
    windKt: num(f.max_wind_speed),
    pressure: num(f.pressure),
    kind: "past",
  }));
  const latest = tc.track[tc.track.length - 1];
  return { fixes, category: latest.intensity, issued: wmoTime(latest.analysis_time) };
}

// ---- JTWC warning, compact .tcw form ----

export type JtwcWarning = {
  points: TrackPoint[];
  radii: WindRadius[];
  motion: StormPayload["motion"];
  issued: string;
  warning: string;
  url: string;
};

// "028N" -> 2.8, "0791E" -> 79.1
export function parseCoord(token: string): number {
  const hemi = token.slice(-1);
  const value = Number(token.slice(0, -1)) / 10;
  return hemi === "S" || hemi === "W" ? -value : value;
}

// "2026120900" (YYYYMMDDHH, UTC) -> epoch ms.
export function parseBaseTime(stamp: string): number {
  const [y, m, d, h] = [stamp.slice(0, 4), stamp.slice(4, 6), stamp.slice(6, 8), stamp.slice(8, 10)].map(Number);
  return Date.UTC(y, m - 1, d, h);
}

export function quadrantRadii(line: string, threshold: number): WindRadius["quadrantsKm"] | null {
  const match = line.match(new RegExp(`R0?${threshold} (\\d{3}) NE QD (\\d{3}) SE QD (\\d{3}) SW QD (\\d{3}) NW QD`));
  if (!match) return null;
  const [ne, se, sw, nw] = match.slice(1, 5).map((v) => Number(v) * NM_TO_KM);
  return ne + se + sw + nw > 0 ? { ne, se, sw, nw } : null;
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The .tcw link for the named storm. Each RSS item covers a whole basin and can list several
// storms, so take the first link after the storm's own "(NAME)" heading.
export function findTcwUrl(rss: string, stormName: string): string | null {
  const marker = `(${stormName.toUpperCase()})`;
  for (const item of rss.split("<item>")) {
    const at = item.toUpperCase().indexOf(marker);
    if (at < 0) continue;
    return item.slice(at).match(/https:\/\/www\.metoc\.navy\.mil\/[^"'<>\s]+\.tcw/)?.[0] ?? null;
  }
  return null;
}

// "004" -> "4", "005A" -> "5A" (JTWC appends a letter to amended or relocated warnings).
export const warningNumber = (field: string | undefined) => (field ?? "").replace(/^0+(?=\d)/, "");

export function parseTcw(tcw: string, stormName: string, tcwUrl: string): JtwcWarning | null {
  const lines = tcw.split("\n");
  const headerRe = new RegExp(`^\\d{10}\\s+\\w+\\s+${escapeRegExp(stormName)}\\b`, "i");
  const header = lines.find((l) => headerRe.test(l.trim()));
  if (!header) return null;
  // e.g. "2026120900 06B KAANI 004 01 245 07 SATL 060": warning 4, moving 245 degrees at 7 kt.
  const [stamp, , , warning, , headingField, speedField] = header.trim().split(/\s+/);
  const headingDeg = Number(headingField);
  const speedKt = Number(speedField);
  const motion = Number.isFinite(headingDeg) && Number.isFinite(speedKt) ? { headingDeg, speedKmh: speedKt * KT_TO_KMH } : null;
  const base = parseBaseTime(stamp);

  const points: TrackPoint[] = [];
  const radii: WindRadius[] = [];
  for (const line of lines) {
    const m = line.match(/^T(\d{3}) (\d{3}[NS]) (\d{4}[EW]) (\d{3})/);
    if (!m) continue;
    const time = new Date(base + Number(m[1]) * 3_600_000).toISOString();
    const lat = parseCoord(m[2]);
    const lon = parseCoord(m[3]);
    points.push({ time, lat, lon, windKt: Number(m[4]), pressure: null, kind: m[1] === "000" ? "current" : "forecast" });
    for (const thresholdKt of RADIUS_THRESHOLDS_KT) {
      const quadrantsKm = quadrantRadii(line, thresholdKt);
      if (quadrantsKm) radii.push({ time, lat, lon, thresholdKt, quadrantsKm });
    }
  }
  if (points.length === 0) return null;
  return { points, radii, motion, issued: new Date(base).toISOString(), warning: warningNumber(warning), url: tcwUrl.replace(/\.tcw$/, "web.txt") };
}

// ---- Blending IMD fixes with the JTWC forecast ----

export type MergedTrack = { track: TrackPoint[]; current: NonNullable<StormPayload["current"]>; useJtwc: boolean };

// Whichever agency has the newer analysis supplies the current position. IMD past fixes always
// come first; the JTWC forecast fills in the track ahead.
export function mergeTrack(imd: ImdFixes | null, jtwc: JtwcWarning | null): MergedTrack | null {
  const latestImd = imd?.fixes.at(-1);
  const jtwcNow = jtwc?.points.find((p) => p.kind === "current");
  if (!latestImd && !jtwcNow) return null;

  if (jtwcNow && (!latestImd || Date.parse(jtwcNow.time) >= Date.parse(latestImd.time))) {
    const start = Date.parse(jtwcNow.time);
    const track = [...(imd?.fixes ?? []).filter((p) => Date.parse(p.time) < start), ...jtwc!.points];
    return { track, current: { ...jtwcNow, source: "JTWC" }, useJtwc: true };
  }

  const imdTime = Date.parse(latestImd!.time);
  const past = imd!.fixes.map((p, i, all) => (i === all.length - 1 ? { ...p, kind: "current" as const } : p));
  const ahead = (jtwc?.points ?? []).filter((p) => p.kind === "forecast" && Date.parse(p.time) > imdTime);
  return { track: [...past, ...ahead], current: { ...latestImd!, kind: "current", source: "IMD" }, useJtwc: false };
}
