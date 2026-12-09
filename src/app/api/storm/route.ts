import { fetchJson, fetchText, json } from "@/lib/fetcher";
import { KT_TO_KMH } from "@/lib/geo";
import type { StormPayload, StormSource, TrackPoint, WindRadius } from "@/lib/types";

const STORM_NAME = "KAANI";
const TTL_SECONDS = 300;
const NM_TO_KM = 1.852;

const JTWC_RSS = "https://www.metoc.navy.mil/jtwc/rss/jtwc.rss";
const JTWC_PAGE = "https://www.metoc.navy.mil/jtwc/jtwc.html";
const WMO_INFORCE = "https://severeweather.wmo.int/json/tc_inforce.json";
const WMO_TC = (sysId: string) => `https://severeweather.wmo.int/json/tc_${sysId}.json`;
const WMO_PAGE = "https://severeweather.wmo.int/tc.html";

const BROWSER_HEADERS = { "user-agent": "Mozilla/5.0 (compatible; thoofaan.com storm tracker)" };

type WmoInforce = { fields: string[]; inforce: (string | null)[][] };
type WmoFix = { analysis_time: string; intensity: string | null; lat: string; lng: string; pressure: string | null; max_wind_speed: string | null };
type WmoTc = { track: WmoFix[] };

const utc = (s: string) => new Date(s.replace(" ", "T") + "Z").toISOString();
const num = (s: string | null | undefined) => (s == null || s === "" ? null : Number(s));

// IMD (RSMC New Delhi) analyses, relayed by the WMO Severe Weather Information Centre.
async function imdFixes(): Promise<{ fixes: TrackPoint[]; category: string | null; issued: string | null } | null> {
  const inforce = await fetchJson<WmoInforce>(WMO_INFORCE, TTL_SECONDS);
  if (!inforce) return null;
  const nameIdx = inforce.fields.indexOf("name");
  const sysIdx = inforce.fields.indexOf("sysid");
  const row = inforce.inforce.find((r) => r[nameIdx]?.toUpperCase() === STORM_NAME);
  if (!row?.[sysIdx]) return null;

  const tc = await fetchJson<WmoTc>(WMO_TC(row[sysIdx]!), TTL_SECONDS);
  if (!tc?.track?.length) return null;
  const fixes: TrackPoint[] = tc.track.map((f) => ({
    time: utc(f.analysis_time),
    lat: Number(f.lat),
    lon: Number(f.lng),
    windKt: num(f.max_wind_speed),
    pressure: num(f.pressure),
    kind: "past",
  }));
  const latest = tc.track[tc.track.length - 1];
  return { fixes, category: latest.intensity, issued: utc(latest.analysis_time) };
}

// "028N" -> 2.8, "0791E" -> 79.1
function parseCoord(token: string): number {
  const hemi = token.slice(-1);
  const value = Number(token.slice(0, -1)) / 10;
  return hemi === "S" || hemi === "W" ? -value : value;
}

function parseBaseTime(stamp: string): number {
  const [y, m, d, h] = [stamp.slice(0, 4), stamp.slice(4, 6), stamp.slice(6, 8), stamp.slice(8, 10)].map(Number);
  return Date.UTC(y, m - 1, d, h);
}

const RADIUS_THRESHOLDS_KT = [34, 50, 64] as const;

function quadrantRadii(line: string, threshold: number): WindRadius["quadrantsKm"] | null {
  const match = line.match(new RegExp(`R0?${threshold} (\\d{3}) NE QD (\\d{3}) SE QD (\\d{3}) SW QD (\\d{3}) NW QD`));
  if (!match) return null;
  const [ne, se, sw, nw] = match.slice(1, 5).map((v) => Number(v) * NM_TO_KM);
  return ne + se + sw + nw > 0 ? { ne, se, sw, nw } : null;
}

// JTWC warning in its compact .tcw form: a header line, then one line per forecast hour.
type JtwcWarning = {
  points: TrackPoint[];
  radii: WindRadius[];
  motion: StormPayload["motion"];
  issued: string;
  warning: string;
  url: string;
};

async function jtwcForecast(): Promise<JtwcWarning | null> {
  const rss = await fetchText(JTWC_RSS, TTL_SECONDS, { headers: BROWSER_HEADERS });
  if (!rss) return null;
  const stormBlock = rss.split("<item>").find((item) => item.toUpperCase().includes(`(${STORM_NAME})`));
  const tcwUrl = stormBlock?.match(/https:\/\/www\.metoc\.navy\.mil\/[^"<>\s]+\.tcw/)?.[0];
  if (!tcwUrl) return null;

  const tcw = await fetchText(tcwUrl, TTL_SECONDS, { headers: BROWSER_HEADERS });
  if (!tcw) return null;
  const lines = tcw.split("\n");
  const header = lines.find((l) => /^\d{10}\s+\w+\s+KAANI/i.test(l.trim()));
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
  return { points, radii, motion, issued: new Date(base).toISOString(), warning: String(Number(warning)), url: tcwUrl.replace(/\.tcw$/, "web.txt") };
}

export async function GET() {
  const [imd, jtwc] = await Promise.all([imdFixes(), jtwcForecast()]);
  const fetchedAt = new Date().toISOString();

  const latestImd = imd?.fixes.at(-1);
  const jtwcNow = jtwc?.points.find((p) => p.kind === "current");
  if (!latestImd && !jtwcNow) {
    return json({ ok: false, name: "Kaani", officialCategory: null, current: null, track: [], windRadii: [], motion: null, sources: [], fetchedAt } satisfies StormPayload, 60);
  }
  const useJtwc = Boolean(jtwcNow && (!latestImd || Date.parse(jtwcNow.time) >= Date.parse(latestImd.time)));

  let track: TrackPoint[];
  let current: StormPayload["current"];
  if (useJtwc) {
    const start = Date.parse(jtwcNow!.time);
    track = [...(imd?.fixes ?? []).filter((p) => Date.parse(p.time) < start), ...jtwc!.points];
    current = { ...jtwcNow!, source: "JTWC" };
  } else {
    const imdTime = Date.parse(latestImd!.time);
    const past = imd!.fixes.map((p, i, all) => (i === all.length - 1 ? { ...p, kind: "current" as const } : p));
    const ahead = (jtwc?.points ?? []).filter((p) => p.kind === "forecast" && Date.parse(p.time) > imdTime);
    track = [...past, ...ahead];
    current = { ...latestImd!, kind: "current", source: "IMD" };
  }

  const sources: StormSource[] = [];
  if (imd) sources.push({ name: "IMD RSMC New Delhi", url: WMO_PAGE, issued: imd.issued, note: "Official classification and past positions, via WMO" });
  if (jtwc) sources.push({ name: `JTWC warning ${jtwc.warning}`, url: jtwc.url ?? JTWC_PAGE, issued: jtwc.issued, note: "Forecast track and gale radius; winds are 1-minute averages" });

  return json(
    {
      ok: true,
      name: "Kaani",
      officialCategory: imd?.category ?? null,
      current,
      track,
      windRadii: jtwc?.radii ?? [],
      motion: useJtwc ? (jtwc?.motion ?? null) : null,
      sources,
      fetchedAt,
    } satisfies StormPayload,
    TTL_SECONDS,
  );
}
