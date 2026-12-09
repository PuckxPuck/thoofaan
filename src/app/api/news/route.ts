import { XMLParser } from "fast-xml-parser";
import { fetchText, json } from "@/lib/fetcher";
import type { NewsItem, NewsPayload } from "@/lib/types";

const TTL_SECONDS = 180;
const MAX_ITEMS = 24;
const MAX_AGE_HOURS = 72;
const BROWSER_HEADERS = { "user-agent": "Mozilla/5.0 (compatible; thoofaan.com storm tracker)" };

const FEEDS = [
  { source: "Atoll Times", url: "https://atolltimes.mv/feed", lang: "en" },
  { source: "Corporate Maldives", url: "https://corporatemaldives.com/feed/", lang: "en" },
  { source: "The Standard", url: "https://standard.mv/feed/", lang: "en" },
  { source: "PSM News", url: "https://psmnews.mv/feed", lang: "dv" },
  { source: "Sun", url: "https://sun.mv/feed", lang: "dv" },
  { source: "Voice", url: "https://voice.mv/feed", lang: "dv" },
  { source: "Dhuvas", url: "https://dhuvas.mv/feed", lang: "dv" },
] as const;

// Storm-related stories only: the storm's name, the hazard words, and the agencies issuing warnings.
const RELEVANT = /kaani|cyclon|storm|weather|met office|meteorolog|alert|ndma|mndf|rough sea|flood|ކާނި|ތޫފާން|މޫސުން|ވައިގެ|ވާރޭ|އެލާޓް|ރާޅު|ކަނޑު|ފެންބޮޑު|ބޮޑުވައި/i;

// Some Dhivehi outlets publish Latin-script headlines, so direction follows the script, not the source.
const THAANA = /[\u0780-\u07BF]/;

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", isArray: (name) => ["item", "entry", "link"].includes(name) });

type RssItem = { title?: string; link?: (string | { "#text"?: string })[]; pubDate?: string; guid?: string | { "#text"?: string } };
type AtomEntry = { title?: string | { "#text"?: string }; link?: { "@href"?: string }[]; published?: string; updated?: string; id?: string };

const text = (v: unknown): string =>
  typeof v === "string" ? v : v && typeof v === "object" && "#text" in v ? String((v as { "#text": unknown })["#text"]) : "";

function decodeEntities(s: string): string {
  return s
    .replace(/<[^>]+>/g, "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

function parseFeed(xml: string, feed: (typeof FEEDS)[number]): NewsItem[] {
  const doc = parser.parse(xml);
  const rssItems: RssItem[] = doc?.rss?.channel?.item ?? [];
  const atomEntries: AtomEntry[] = doc?.feed?.entry ?? [];

  const fromRss = rssItems.map((i) => ({
    title: decodeEntities(text(i.title)),
    url: text(i.link?.[0]),
    published: i.pubDate ?? "",
    id: text(i.guid) || text(i.link?.[0]),
  }));
  const fromAtom = atomEntries.map((e) => ({
    title: decodeEntities(text(e.title)),
    url: e.link?.[0]?.["@href"] ?? "",
    published: e.published ?? e.updated ?? "",
    id: e.id ?? e.link?.[0]?.["@href"] ?? "",
  }));

  return [...fromRss, ...fromAtom]
    .filter((i) => i.title && i.url.startsWith("http") && !Number.isNaN(Date.parse(i.published)))
    .map((i) => ({
      id: `${feed.source}:${i.id}`,
      title: i.title,
      url: i.url,
      source: feed.source,
      published: new Date(i.published).toISOString(),
      lang: THAANA.test(i.title) ? ("dv" as const) : ("en" as const),
    }));
}

export async function GET() {
  const results = await Promise.all(
    FEEDS.map(async (feed) => {
      const xml = await fetchText(feed.url, TTL_SECONDS, { headers: BROWSER_HEADERS });
      if (!xml) return [];
      try {
        return parseFeed(xml, feed);
      } catch {
        return [];
      }
    }),
  );

  const cutoff = Date.now() - MAX_AGE_HOURS * 3_600_000;
  const items = results
    .flat()
    .filter((i) => Date.parse(i.published) > cutoff && RELEVANT.test(i.title))
    .sort((a, b) => b.published.localeCompare(a.published))
    .slice(0, MAX_ITEMS);

  const ok = results.some((r) => r.length > 0);
  return json({ ok, items, fetchedAt: new Date().toISOString() } satisfies NewsPayload, ok ? TTL_SECONDS : 60);
}
