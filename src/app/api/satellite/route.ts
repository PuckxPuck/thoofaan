import { fetchText, json } from "@/lib/fetcher";
import type { SatellitePayload } from "@/lib/types";

const TTL_SECONDS = 600;
const FRAME_STEP_MINUTES = 30;
const FRAME_COUNT = 13;
const CAPABILITIES_URL = "https://view.eumetsat.int/geoserver/msg_iodc/ir108/ows?service=WMS&version=1.3.0&request=GetCapabilities";

export async function GET() {
  const xml = await fetchText(CAPABILITIES_URL, TTL_SECONDS);
  const latest = xml?.match(/<Dimension name="time" default="([^"]+)"/)?.[1];
  const latestMs = latest ? Date.parse(latest) : NaN;
  if (Number.isNaN(latestMs)) {
    return json({ ok: false, frames: [], fetchedAt: new Date().toISOString() } satisfies SatellitePayload, 60);
  }
  const frames = Array.from({ length: FRAME_COUNT }, (_, i) =>
    new Date(latestMs - (FRAME_COUNT - 1 - i) * FRAME_STEP_MINUTES * 60_000).toISOString().replace(".000Z", "Z"),
  );
  return json({ ok: true, frames, fetchedAt: new Date().toISOString() } satisfies SatellitePayload, TTL_SECONDS);
}
