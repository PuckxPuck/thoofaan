import islandIndex from "../../../../public/islands/index.json";
import { fetchJson, json } from "@/lib/fetcher";
import type { IslandSeaPayload, SeaHour } from "@/lib/types";

const TTL_SECONDS = 1800;
const FAILURE_TTL_SECONDS = 60;

const VARIABLES = {
  seaLevelM: "sea_level_height_msl",
  waveM: "wave_height",
  wavePeriodS: "wave_period",
  waveFromDeg: "wave_direction",
  swellM: "swell_wave_height",
  swellPeriodS: "swell_wave_period",
  swellFromDeg: "swell_wave_direction",
  windWaveM: "wind_wave_height",
} as const satisfies Record<Exclude<keyof SeaHour, "time">, string>;

type Field = keyof typeof VARIABLES;
type MarinePoint = { hourly: Partial<Record<string, (number | null)[]>> & { time: number[] } };

const FIELDS = Object.keys(VARIABLES) as Field[];

const marineUrl = (lat: number, lon: number) =>
  `https://marine-api.open-meteo.com/v1/marine?latitude=${lat}&longitude=${lon}` +
  `&hourly=${Object.values(VARIABLES).join(",")}` +
  "&cell_selection=sea&timeformat=unixtime&past_days=1&forecast_days=7";

function hours(point: MarinePoint): SeaHour[] {
  const out: SeaHour[] = [];
  point.hourly.time.forEach((t, i) => {
    const hour = { time: new Date(t * 1000).toISOString() } as SeaHour;
    for (const field of FIELDS) {
      const value = point.hourly[VARIABLES[field]]?.[i];
      hour[field] = typeof value === "number" && Number.isFinite(value) ? value : null;
    }
    if (FIELDS.some((f) => hour[f] != null)) out.push(hour);
  });
  return out;
}

export async function GET(request: Request) {
  const slug = new URL(request.url).searchParams.get("slug") ?? "";
  const fetchedAt = new Date().toISOString();
  const failure = { ok: false, slug, hours: [], fetchedAt } satisfies IslandSeaPayload;

  const island = islandIndex.islands.find((i) => i.slug === slug);
  if (!island) return json(failure, FAILURE_TTL_SECONDS);

  const point = await fetchJson<MarinePoint>(marineUrl(island.lat, island.lon), TTL_SECONDS);
  if (!point?.hourly?.time) return json(failure, FAILURE_TTL_SECONDS);

  const sea = hours(point);
  if (!sea.length) return json(failure, FAILURE_TTL_SECONDS);
  return json({ ok: true, slug, hours: sea, fetchedAt } satisfies IslandSeaPayload, TTL_SECONDS);
}
