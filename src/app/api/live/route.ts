import { fetchText, json } from "@/lib/fetcher";
import { LIVE_TV } from "@/lib/sources";
import type { LivePayload } from "@/lib/types";

const TTL_SECONDS = 300;
const BROWSER_HEADERS = {
  "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36",
  "accept-language": "en",
};

// A channel's /live URL resolves to its current broadcast; when nothing is live it falls back to the channel page.
async function currentBroadcast(channelId: string): Promise<string | null> {
  const html = await fetchText(`https://www.youtube.com/channel/${channelId}/live`, TTL_SECONDS, { headers: BROWSER_HEADERS });
  const videoId = html?.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})"/)?.[1];
  if (!videoId || html?.includes('"playableInEmbed":false')) return null;
  return videoId;
}

export async function GET() {
  const channels = await Promise.all(LIVE_TV.map(async (c) => ({ channelId: c.channelId, videoId: await currentBroadcast(c.channelId) })));
  return json({ channels, fetchedAt: new Date().toISOString() } satisfies LivePayload, TTL_SECONDS);
}
