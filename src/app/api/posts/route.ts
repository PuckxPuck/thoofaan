import { getCloudflareContext } from "@opennextjs/cloudflare";
import { AGENCY_SITES } from "@/lib/agencySites";
import { fetchText, json } from "@/lib/fetcher";
import { fetchXflux } from "@/lib/xflux";
import { OFFICIAL_ACCOUNTS } from "@/lib/sources";
import type { PostImage, PostsPayload, SocialPost } from "@/lib/types";

// X's public embed timeline, read server-side so it also works where the widget script is blocked.
const TIMELINE = (handle: string) => `https://syndication.twitter.com/srv/timeline-profile/screen-name/${handle}`;
// X rate-limits this endpoint per IP; a longer cache plus the last good copy keeps posts showing.
const TTL_SECONDS = 600;
const MAX_POSTS = 8;
const BROWSER_HEADERS = { "user-agent": "Mozilla/5.0 (compatible; thoofaan.com storm tracker)", "accept-language": "en" };

// The last good timeline per account lives in KV: global and durable, unlike the per-data-centre edge cache.
type SavedPosts = { posts: SocialPost[]; savedAt: string };
type KvStore = { get(key: string): Promise<string | null>; put(key: string, value: string): Promise<void> };
const KV_KEY = (handle: string) => `posts:${handle.toLowerCase()}`;

type Bindings = { SOCIAL_CACHE?: KvStore; XFLUX_API_KEY?: string };

function bindings(): Bindings {
  try {
    return getCloudflareContext().env as unknown as Bindings;
  } catch {
    return {};
  }
}

async function readSaved(kv: KvStore | null, handle: string): Promise<SavedPosts | null> {
  try {
    const raw = await kv?.get(KV_KEY(handle));
    return raw ? (JSON.parse(raw) as SavedPosts) : null;
  } catch {
    return null;
  }
}

type Media = { type?: string; media_url_https?: string; ext_alt_text?: string; original_info?: { width?: number; height?: number } };
type Tweet = {
  id_str?: string;
  entities?: { media?: Media[] };
  extended_entities?: { media?: Media[] };
  created_at?: string;
  full_text?: string;
  text?: string;
  user?: { screen_name?: string };
  retweeted_status?: Tweet;
};
type Entry = { type?: string; content?: { tweet?: Tweet } };

function imagesOf(tweet: Tweet): PostImage[] {
  const media = tweet.extended_entities?.media ?? tweet.entities?.media ?? [];
  return media
    .filter((m) => m.media_url_https?.startsWith("https://pbs.twimg.com/") && (m.type === "photo" || m.type === undefined))
    .slice(0, 4)
    .map((m) => ({
      url: `${m.media_url_https}?name=medium`,
      width: m.original_info?.width ?? 1200,
      height: m.original_info?.height ?? 675,
      alt: m.ext_alt_text ?? null,
    }));
}

function cleanText(text: string): string {
  return text
    .replace(/https:\/\/t\.co\/\w+\s*$/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

function parseTimeline(html: string, handle: string): SocialPost[] | null {
  const match = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!match) {
    console.warn(`posts: no timeline data for ${handle} (${html.length} bytes)`);
    return null;
  }
  try {
    const data = JSON.parse(match[1]);
    const entries: Entry[] = data?.props?.pageProps?.timeline?.entries ?? [];
    return entries
      .map((e) => e.content?.tweet)
      .filter((t): t is Tweet => Boolean(t?.id_str && t.created_at))
      .map((t) => {
        const original = t.retweeted_status ?? t;
        const author = original.user?.screen_name ?? handle;
        return {
          id: t.id_str!,
          url: `https://x.com/${author}/status/${original.id_str ?? t.id_str}`,
          text: cleanText(original.full_text ?? original.text ?? ""),
          published: new Date(t.created_at!).toISOString(),
          repostOf: t.retweeted_status ? author : null,
          images: imagesOf(original),
        };
      })
      .filter((p) => (p.text || p.images.length > 0) && !Number.isNaN(Date.parse(p.published)))
      .sort((a, b) => b.published.localeCompare(a.published))
      .slice(0, MAX_POSTS);
  } catch {
    return null;
  }
}

// X's public feed sometimes serves a months-old timeline; that counts as a failure.
const FEED_STALE_DAYS = 3;

const latest = (posts: SocialPost[] | null) => (posts?.length ? Date.parse(posts[0].published) : 0);
const isCurrent = (posts: SocialPost[] | null): posts is SocialPost[] => Date.now() - latest(posts) < FEED_STALE_DAYS * 86_400_000;
const newest = (...options: (SocialPost[] | null)[]) =>
  options.reduce<SocialPost[] | null>((best, next) => (latest(next) > latest(best) ? next : best), null);

export async function GET(request: Request) {
  const requested = new URL(request.url).searchParams.get("handle") ?? "";
  const account = OFFICIAL_ACCOUNTS.find((a) => a.handle.toLowerCase() === requested.toLowerCase());
  const fetchedAt = new Date().toISOString();
  if (!account) return json({ ok: false, handle: requested, posts: [], via: null, siteName: null, fetchedAt } satisfies PostsPayload, 60);

  const env = bindings();
  const kv = env.SOCIAL_CACHE ?? null;
  const saved = await readSaved(kv, account.handle);
  const savedAgeSeconds = saved ? (Date.now() - Date.parse(saved.savedAt)) / 1000 : Infinity;
  if (saved && savedAgeSeconds < TTL_SECONDS && isCurrent(saved.posts)) {
    return json({ ok: true, handle: account.handle, posts: saved.posts, via: "x", siteName: null, fetchedAt: saved.savedAt } satisfies PostsPayload, TTL_SECONDS);
  }

  const html = await fetchText(TIMELINE(account.handle), TTL_SECONDS, { headers: BROWSER_HEADERS });
  const fromFeed = html ? parseTimeline(html, account.handle) : null;
  const posts = isCurrent(fromFeed) ? fromFeed : newest(fromFeed, saved?.posts ?? null, await fetchXflux(account.handle, env.XFLUX_API_KEY, kv));
  if (posts && posts.length > 0) {
    try {
      await kv?.put(KV_KEY(account.handle), JSON.stringify({ posts, savedAt: fetchedAt } satisfies SavedPosts));
    } catch {
      // Still serve what we just fetched.
    }
    return json({ ok: true, handle: account.handle, posts, via: "x", siteName: null, fetchedAt } satisfies PostsPayload, TTL_SECONDS);
  }
  if (saved) {
    return json({ ok: true, handle: account.handle, posts: saved.posts, via: "x", siteName: null, fetchedAt: saved.savedAt } satisfies PostsPayload, 120);
  }
  const site = AGENCY_SITES[account.handle];
  const sitePosts = site ? await site.read() : null;
  if (site && sitePosts?.length) {
    return json({ ok: true, handle: account.handle, posts: sitePosts, via: "site", siteName: site.name, fetchedAt } satisfies PostsPayload, 300);
  }
  return json({ ok: false, handle: account.handle, posts: [], via: null, siteName: null, fetchedAt } satisfies PostsPayload, 60);
}
