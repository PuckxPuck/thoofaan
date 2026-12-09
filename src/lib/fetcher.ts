const USER_AGENT = "thoofaan.com storm tracker (+https://thoofaan.com)";
const DEFAULT_TIMEOUT_MS = 8000;
// During an upstream outage the last good copy beats "unavailable"; the UI flags its age.
const LAST_GOOD_TTL_SECONDS = 2 * 24 * 3600;
const BROWSER_MAX_AGE_SECONDS = 30;

type EdgeCache = { match(req: Request): Promise<Response | undefined>; put(req: Request, res: Response): Promise<void> };

function edgeCache(): EdgeCache | null {
  const store = (globalThis as unknown as { caches?: { default?: EdgeCache } }).caches;
  return store?.default ?? null;
}

const memory = new Map<string, { expires: number; body: string }>();

const lastGoodUrl = (url: string) => `${url}${url.includes("?") ? "&" : "?"}__thoofaan_last_good=1`;

async function cacheGet(cache: EdgeCache | null, url: string): Promise<string | null> {
  if (!cache) {
    const hit = memory.get(url);
    return hit && hit.expires > Date.now() ? hit.body : null;
  }
  try {
    const hit = await cache.match(new Request(url));
    return hit ? await hit.text() : null;
  } catch {
    return null;
  }
}

async function cachePut(cache: EdgeCache | null, url: string, body: string, ttlSeconds: number): Promise<void> {
  if (!cache) {
    memory.set(url, { expires: Date.now() + ttlSeconds * 1000, body });
    return;
  }
  try {
    await cache.put(new Request(url), new Response(body, { headers: { "cache-control": `public, max-age=${ttlSeconds}` } }));
  } catch {
    // A failed cache write must not throw away a good upstream response.
  }
}

async function fetchUpstream(url: string, init?: RequestInit): Promise<string | null> {
  try {
    const res = await fetch(url, {
      ...init,
      headers: { "user-agent": USER_AGENT, accept: "*/*", ...(init?.headers ?? {}) },
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });
    if (res.ok) return await res.text();
    console.warn(`upstream ${res.status} ${url}`);
    return null;
  } catch (error) {
    console.warn(`upstream failed ${url}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

// Fetch an upstream resource as text, cached for ttlSeconds at the Cloudflare edge (or in
// memory during local dev), falling back to the last good copy. Never throws: null on failure.
export async function fetchText(url: string, ttlSeconds: number, init?: RequestInit): Promise<string | null> {
  const cache = edgeCache();
  const fresh = await cacheGet(cache, url);
  if (fresh !== null) return fresh;

  const body = await fetchUpstream(url, init);
  if (body === null) return cacheGet(cache, lastGoodUrl(url));

  await Promise.all([cachePut(cache, url, body, ttlSeconds), cachePut(cache, lastGoodUrl(url), body, LAST_GOOD_TTL_SECONDS)]);
  return body;
}

export async function fetchJson<T>(url: string, ttlSeconds: number, init?: RequestInit): Promise<T | null> {
  const text = await fetchText(url, ttlSeconds, init);
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export function json(data: unknown, maxAgeSeconds: number): Response {
  return Response.json(data, {
    headers: {
      "cache-control": `public, max-age=${Math.min(maxAgeSeconds, BROWSER_MAX_AGE_SECONDS)}, s-maxage=${maxAgeSeconds}`,
    },
  });
}

// Binary variant for images: cached at the edge for ttlSeconds. Null on failure, never throws.
export async function fetchBytes(url: string, ttlSeconds: number): Promise<{ body: ArrayBuffer; type: string } | null> {
  const cache = edgeCache();
  const key = new Request(url);
  try {
    const hit = await cache?.match(key);
    if (hit) return { body: await hit.arrayBuffer(), type: hit.headers.get("content-type") ?? "application/octet-stream" };
  } catch {
    // Fall through to upstream.
  }
  try {
    const res = await fetch(url, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS * 2) });
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !type.startsWith("image/")) {
      console.warn(`upstream ${res.status} ${type} ${url}`);
      return null;
    }
    const body = await res.arrayBuffer();
    try {
      await cache?.put(key, new Response(body, { headers: { "content-type": type, "cache-control": `public, max-age=${ttlSeconds}` } }));
    } catch {
      // Serve the image even if caching fails.
    }
    return { body, type };
  } catch (error) {
    console.warn(`upstream failed ${url}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}
