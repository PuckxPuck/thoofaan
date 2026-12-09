import { METAR_STATIONS } from "@/lib/atolls";
import { fetchJson, json } from "@/lib/fetcher";
import type { Observation, ObservationsPayload } from "@/lib/types";

const TTL_SECONDS = 300;
const KT_TO_KMH = 1.852;

type Metar = {
  icaoId: string;
  reportTime: string;
  wdir: number | string | null;
  wspd: number | null;
  wgst: number | null;
  altim: number | null;
  temp: number | null;
  visib: number | string | null;
  rawOb: string;
};

const URL = `https://aviationweather.gov/api/data/metar?ids=${METAR_STATIONS.map((s) => s.icao).join(",")}&format=json&hours=3`;

const toKmh = (kt: number | null) => (kt == null ? null : Math.round(kt * KT_TO_KMH));

export async function GET() {
  const metars = await fetchJson<Metar[]>(URL, TTL_SECONDS);
  if (!metars) {
    return json({ ok: false, stations: [], fetchedAt: new Date().toISOString() } satisfies ObservationsPayload, 60);
  }

  const stations: Observation[] = METAR_STATIONS.flatMap((station) => {
    const latest = metars
      .filter((m) => m.icaoId === station.icao)
      .sort((a, b) => b.reportTime.localeCompare(a.reportTime))[0];
    if (!latest) return [];
    return [
      {
        icao: station.icao,
        name: station.name,
        atoll: station.atoll,
        observedAt: latest.reportTime,
        windDir: typeof latest.wdir === "number" ? latest.wdir : null,
        windKmh: toKmh(latest.wspd),
        gustKmh: toKmh(latest.wgst),
        pressure: latest.altim,
        tempC: latest.temp,
        visibility: latest.visib == null ? null : String(latest.visib),
        raw: latest.rawOb,
      },
    ];
  });

  return json({ ok: true, stations, fetchedAt: new Date().toISOString() } satisfies ObservationsPayload, TTL_SECONDS);
}
