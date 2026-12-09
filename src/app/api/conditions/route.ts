import { ATOLLS } from "@/lib/atolls";
import { fetchJson, json } from "@/lib/fetcher";
import type { AtollConditions, ConditionsPayload } from "@/lib/types";

const TTL_SECONDS = 600;
const HOURS = 72;

type ForecastPoint = {
  current: { time: string; wind_speed_10m: number; wind_gusts_10m: number; wind_direction_10m: number; pressure_msl: number; precipitation: number };
  hourly: { time: string[]; wind_speed_10m: number[]; wind_gusts_10m: number[]; precipitation: number[]; pressure_msl: number[] };
};
type MarinePoint = { hourly: { time: string[]; wave_height: (number | null)[] } };

const lats = ATOLLS.map((a) => a.lat).join(",");
const lons = ATOLLS.map((a) => a.lon).join(",");

const FORECAST_URL =
  `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lons}` +
  "&current=wind_speed_10m,wind_gusts_10m,wind_direction_10m,pressure_msl,precipitation" +
  "&hourly=wind_speed_10m,wind_gusts_10m,precipitation,pressure_msl" +
  "&wind_speed_unit=kmh&timezone=Indian%2FMaldives&forecast_days=4";

const MARINE_URL =
  `https://marine-api.open-meteo.com/v1/marine?latitude=${lats}&longitude=${lons}` +
  "&hourly=wave_height&timezone=Indian%2FMaldives&forecast_days=4";

const withOffset = (local: string) => `${local}:00+05:00`;

function currentHourIndex(times: string[]): number {
  const nowLocal = new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 13);
  const i = times.findIndex((t) => t.slice(0, 13) === nowLocal);
  return Math.max(0, i);
}

export async function GET() {
  const [forecast, marine] = await Promise.all([
    fetchJson<ForecastPoint[]>(FORECAST_URL, TTL_SECONDS),
    fetchJson<MarinePoint[]>(MARINE_URL, TTL_SECONDS),
  ]);

  if (!forecast) {
    return json({ ok: false, atolls: [], fetchedAt: new Date().toISOString() } satisfies ConditionsPayload, 60);
  }

  const atolls: AtollConditions[] = ATOLLS.map((atoll, i) => {
    const point = forecast[i];
    const start = currentHourIndex(point.hourly.time);
    const end = start + HOURS;
    const waves = marine?.[i]?.hourly.wave_height.slice(start, end) ?? [];
    return {
      code: atoll.code,
      current: {
        time: withOffset(point.current.time),
        wind: point.current.wind_speed_10m,
        gust: point.current.wind_gusts_10m,
        direction: point.current.wind_direction_10m,
        pressure: point.current.pressure_msl,
        rain: point.current.precipitation,
      },
      hourly: {
        time: point.hourly.time.slice(start, end).map(withOffset),
        wind: point.hourly.wind_speed_10m.slice(start, end),
        gust: point.hourly.wind_gusts_10m.slice(start, end),
        rain: point.hourly.precipitation.slice(start, end),
        pressure: point.hourly.pressure_msl.slice(start, end),
        wave: waves,
      },
    };
  });

  return json({ ok: true, atolls, fetchedAt: new Date().toISOString() } satisfies ConditionsPayload, TTL_SECONDS);
}
