import islandIndex from "../../../../public/islands/index.json";
import { fetchJson, json } from "@/lib/fetcher";
import type { IslandWindPayload, ModelSeries, WindHour } from "@/lib/types";

const TTL_SECONDS = 1800;
const FAILURE_TTL_SECONDS = 60;

const MODELS = [
  { id: "ecmwf_ifs025", label: "ECMWF" },
  { id: "gfs_seamless", label: "GFS" },
  { id: "icon_seamless", label: "ICON" },
  { id: "gem_seamless", label: "GEM" },
  { id: "jma_seamless", label: "JMA" },
  { id: "meteofrance_seamless", label: "Météo-France" },
  { id: "ukmo_seamless", label: "UKMO" },
  { id: "cma_grapes_global", label: "CMA" },
] as const;

type Model = (typeof MODELS)[number];
type ForecastPoint = { hourly: Record<string, (number | null)[]> & { time: number[] } };

const forecastUrl = (lat: number, lon: number) =>
  `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
  "&hourly=wind_speed_10m,wind_direction_10m,wind_gusts_10m" +
  `&models=${MODELS.map((m) => m.id).join(",")}` +
  "&wind_speed_unit=kmh&timeformat=unixtime&past_days=1&forecast_days=5";

function series(point: ForecastPoint, model: Model): ModelSeries {
  const speed = point.hourly[`wind_speed_10m_${model.id}`] ?? [];
  const direction = point.hourly[`wind_direction_10m_${model.id}`] ?? [];
  const gust = point.hourly[`wind_gusts_10m_${model.id}`] ?? [];
  const hours: WindHour[] = [];
  point.hourly.time.forEach((t, i) => {
    const speedKmh = speed[i];
    const dirDeg = direction[i];
    if (speedKmh == null || dirDeg == null) return;
    hours.push({ time: new Date(t * 1000).toISOString(), speedKmh, gustKmh: gust[i] ?? null, dirDeg });
  });
  return { model: model.id, label: model.label, hours };
}

export async function GET(request: Request) {
  const slug = new URL(request.url).searchParams.get("slug") ?? "";
  const fetchedAt = new Date().toISOString();
  const failure = { ok: false, slug, models: [], fetchedAt } satisfies IslandWindPayload;

  const island = islandIndex.islands.find((i) => i.slug === slug);
  if (!island) return json(failure, FAILURE_TTL_SECONDS);

  const point = await fetchJson<ForecastPoint>(forecastUrl(island.lat, island.lon), TTL_SECONDS);
  if (!point?.hourly?.time) return json(failure, FAILURE_TTL_SECONDS);

  const models = MODELS.map((m) => series(point, m)).filter((m) => m.hours.length > 0);
  if (!models.length) return json(failure, FAILURE_TTL_SECONDS);
  return json({ ok: true, slug, models, fetchedAt } satisfies IslandWindPayload, TTL_SECONDS);
}
