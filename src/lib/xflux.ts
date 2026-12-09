import type { SocialPost } from "./types";

// XFlux: a third-party, read-only X API (not affiliated with X). The free plan allows 1,000 calls a month,
// counted per request, so it is only a backup for when X's public feed fails or is stale, at most once
// per CALL_GAP_SECONDS per account, with a hard monthly stop just below the quota.
const XFLUX_HANDLES = new Set(["MetMaldives", "NDMAmv", "Indiametdept"]);
const CALL_GAP_SECONDS = 30 * 60;
const MONTHLY_CAP = 900;
const MAX_POSTS = 8;
const BASE = "https://www.xfluxapi.com/api/v1";

type Kv = { get(key: string): Promise<string | null>; put(key: string, value: string): Promise<void> };
type XfluxTweet = { id?: string; text?: string; created_at?: string };

const budgetKey = () => `xflux:calls:${new Date().toISOString().slice(0, 7)}`;
const lastCallKey = (handle: string) => `xflux:last:${handle}`;

async function takeBudget(kv: Kv, handle: string): Promise<boolean> {
  const last = Number((await kv.get(lastCallKey(handle))) ?? 0);
  if (Date.now() - last < CALL_GAP_SECONDS * 1000) return false;
  const used = Number((await kv.get(budgetKey())) ?? 0);
  if (used >= MONTHLY_CAP) return false;
  await kv.put(budgetKey(), String(used + 1));
  await kv.put(lastCallKey(handle), String(Date.now()));
  return true;
}

export async function fetchXflux(handle: string, apiKey: string | undefined, kv: Kv | null): Promise<SocialPost[] | null> {
  if (!apiKey || !kv || !XFLUX_HANDLES.has(handle)) return null;
  try {
    if (!(await takeBudget(kv, handle))) return null;
    const res = await fetch(`${BASE}/users/${encodeURIComponent(handle)}/tweets?limit=${MAX_POSTS}`, {
      headers: { "X-API-Key": apiKey },
      signal: AbortSignal.timeout(10_000),
    });
    console.log(`xflux ${res.status} ${handle} quota ${res.headers.get("x-quota-remaining")}/${res.headers.get("x-quota-limit")}`);
    if (!res.ok) {
      return null;
    }
    const body = (await res.json()) as { data?: XfluxTweet[] };
    const posts = (body.data ?? [])
      .filter((t) => t.id && t.text && t.created_at && !Number.isNaN(Date.parse(t.created_at)))
      .map((t) => ({
        id: t.id!,
        url: `https://x.com/${handle}/status/${t.id}`,
        text: t.text!.replace(/https:\/\/t\.co\/\w+\s*$/g, "").trim(),
        published: new Date(t.created_at!).toISOString(),
        repostOf: null,
        images: [],
      }))
      .sort((a, b) => b.published.localeCompare(a.published))
      .slice(0, MAX_POSTS);
    return posts.length ? posts : null;
  } catch (error) {
    console.warn(`xflux failed ${handle}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}
