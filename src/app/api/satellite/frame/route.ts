import { fetchBytes } from "@/lib/fetcher";
import { eumetsatFrameUrl } from "@/lib/satellite";

// Past frames never change, so each is rendered by EUMETSAT once and then served from the edge.
const FRAME_TTL_SECONDS = 2 * 24 * 3600;
const MAX_AGE_HOURS = 24;
const FRAME_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:(00|15|30|45):00Z$/;

export async function GET(request: Request) {
  const time = new URL(request.url).searchParams.get("t") ?? "";
  const ageHours = (Date.now() - Date.parse(time)) / 3_600_000;
  if (!FRAME_TIME.test(time) || !(ageHours >= -1 && ageHours <= MAX_AGE_HOURS)) {
    return new Response("Bad frame time", { status: 400 });
  }
  const image = await fetchBytes(eumetsatFrameUrl(time), FRAME_TTL_SECONDS);
  if (!image) return new Response("Frame unavailable", { status: 502 });
  return new Response(image.body, {
    headers: { "content-type": image.type, "cache-control": `public, max-age=${FRAME_TTL_SECONDS}, immutable` },
  });
}
