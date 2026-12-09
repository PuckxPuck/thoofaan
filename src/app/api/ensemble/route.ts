import { ATOLLS } from "@/lib/atolls";
import { fetchJson, json } from "@/lib/fetcher";
import type { AtollEnsemble, EnsemblePayload } from "@/lib/types";

const TTL_SECONDS = 3600;
const HOURS_AHEAD = 72;
const GALE_KMH = 63;
const STORM_KMH = 89;

type EnsemblePoint = { hourly: Record<string, (number | null)[] | string[]> & { time: string[] } };

const URL =
  "https://ensemble-api.open-meteo.com/v1/ensemble" +
  `?latitude=${ATOLLS.map((a) => a.lat).join(",")}&longitude=${ATOLLS.map((a) => a.lon).join(",")}` +
  "&hourly=wind_speed_10m&models=ecmwf_ifs025&wind_speed_unit=kmh&forecast_days=4&timeformat=unixtime";

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function summarise(point: EnsemblePoint): Omit<AtollEnsemble, "code"> & { members: number } {
  const times = point.hourly.time as unknown as number[];
  const nowSec = Date.now() / 1000;
  const start = Math.max(0, times.findIndex((t) => t >= nowSec - 3600));
  const end = start + HOURS_AHEAD;
  const members = Object.keys(point.hourly).filter((k) => k.startsWith("wind_speed_10m"));
  let gale = 0;
  let storm = 0;
  const firstGale: number[] = [];
  for (const key of members) {
    const series = (point.hourly[key] as (number | null)[]).slice(start, end);
    const firstIndex = series.findIndex((v) => (v ?? 0) >= GALE_KMH);
    if (firstIndex >= 0) {
      gale++;
      firstGale.push(times[start + firstIndex]);
    }
    if (series.some((v) => (v ?? 0) >= STORM_KMH)) storm++;
  }
  const first = median(firstGale);
  return {
    members: members.length,
    galeChance: members.length ? gale / members.length : 0,
    stormChance: members.length ? storm / members.length : 0,
    firstGale: first == null ? null : new Date(first * 1000).toISOString(),
  };
}

export async function GET() {
  const points = await fetchJson<EnsemblePoint[]>(URL, TTL_SECONDS);
  if (!points || points.length !== ATOLLS.length) {
    return json({ ok: false, members: 0, atolls: [], fetchedAt: new Date().toISOString() } satisfies EnsemblePayload, 60);
  }
  const summaries = points.map(summarise);
  const atolls = ATOLLS.map((a, i) => {
    const { galeChance, stormChance, firstGale } = summaries[i];
    return { code: a.code, galeChance, stormChance, firstGale };
  });
  return json({ ok: true, members: summaries[0].members, atolls, fetchedAt: new Date().toISOString() } satisfies EnsemblePayload, TTL_SECONDS);
}
