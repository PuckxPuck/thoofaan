import { fetchText } from "./fetcher";
import type { SocialPost } from "./types";

// Agencies' own websites, used when X refuses our server. None of them publishes a feed, so each
// reader takes the latest items from the public listing page. A reader returns null on failure.

const TTL_SECONDS = 600;
const MAX_ITEMS = 8;
const MVT_OFFSET = "+05:00";

type SiteReader = { name: string; read: () => Promise<SocialPost[] | null> };

const post = (id: string, url: string, text: string, published: string): SocialPost => ({ id, url, text, published, repostOf: null, images: [] });
const valid = (p: SocialPost) => p.text.length > 0 && !Number.isNaN(Date.parse(p.published));
const unique = (posts: SocialPost[]) => [...new Map(posts.map((p) => [p.id, p])).values()];
const newestFirst = (posts: SocialPost[]) =>
  unique(posts.filter(valid))
    .sort((a, b) => b.published.localeCompare(a.published))
    .slice(0, MAX_ITEMS);

const decode = (text: string) =>
  text.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();

type MaleCityItem = { publishedDate?: string; date?: string; title?: string; titleEn?: string; sequenceId?: number };

async function maleCity(): Promise<SocialPost[] | null> {
  const pages = await Promise.all(
    (["announcements", "news"] as const).map(async (kind) => {
      const html = await fetchText(`https://malecity.gov.mv/${kind}`, TTL_SECONDS);
      const data = html?.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1];
      if (!data) return [];
      try {
        const items: MaleCityItem[] = JSON.parse(data)?.props?.pageProps?.[kind] ?? [];
        return items.map((i) =>
          post(`mcc-${kind}-${i.sequenceId}`, `https://malecity.gov.mv/${kind}/${i.sequenceId}`, decode(i.title || i.titleEn || ""), i.publishedDate ?? i.date ?? ""),
        );
      } catch {
        return [];
      }
    }),
  );
  const posts = pages.flat();
  return posts.length ? newestFirst(posts) : null;
}

async function mndf(): Promise<SocialPost[] | null> {
  const html = await fetchText("https://mndf.gov.mv/", TTL_SECONDS);
  if (!html) return null;
  const pattern = /<a href="(mndf\/en\/news-article[a-z-]*\.php\?article=(\d+))">([^<]+)<\/a><\/h3>\s*<p class="bDate">(\d{2})-(\d{2})-(\d{4}), (\d{2}:\d{2})<\/p>/g;
  const posts = [...html.matchAll(pattern)].map(([, path, id, title, d, m, y, time]) =>
    post(`mndf-${id}`, `https://mndf.gov.mv/${path}`, decode(title), `${y}-${m}-${d}T${time}:00${MVT_OFFSET}`),
  );
  return posts.length ? newestFirst(posts) : null;
}

// Dhivehi month names, matched on their first letter and vowel sign.
const DHIVEHI_MONTHS: Record<string, string> = {
  "ޖަ": "01", "ފެ": "02", "މާ": "03", "އޭ": "04", "މެ": "05", "ޖޫ": "06",
  "ޖު": "07", "އޯ": "08", "ސެ": "09", "އޮ": "10", "ނޮ": "11", "ޑި": "12",
};

function dhivehiDate(text: string): string {
  const m = text.match(/(\d{1,2})\s+(\S+)\s+(\d{4})/);
  const month = m ? DHIVEHI_MONTHS[m[2].slice(0, 2)] : undefined;
  return m && month ? `${m[3]}-${month}-${m[1].padStart(2, "0")}T12:00:00${MVT_OFFSET}` : "";
}

async function ndma(): Promise<SocialPost[] | null> {
  const pages = await Promise.all(
    ["news", "press-releases"].map(async (kind) => {
      const html = await fetchText(`https://ndma.gov.mv/dv/${kind}`, TTL_SECONDS);
      if (!html) return [];
      const links = html.matchAll(new RegExp(`<a [^>]*href="?(https://ndma\\.gov\\.mv/dv/${kind}/[^">\\s]+)"?[^>]*>([\\s\\S]*?)</a>`, "g"));
      return [...links].map(([, url, body]) => {
        const parts = body.split(/<[^>]+>/).map(decode).filter(Boolean);
        const dateText = parts.find((p) => /\d{4}/.test(p) && /\d{1,2}\s/.test(p)) ?? "";
        const title = parts.find((p) => p !== dateText && p.length > 12) ?? "";
        return post(`ndma-${url.split("/").pop()}`, url, title, dhivehiDate(dateText));
      });
    }),
  );
  const posts = pages.flat();
  return posts.length ? newestFirst(posts) : null;
}

export const AGENCY_SITES: Record<string, SiteReader> = {
  MaleCitymv: { name: "malecity.gov.mv", read: maleCity },
  MNDF_Official: { name: "mndf.gov.mv", read: mndf },
  NDMAmv: { name: "ndma.gov.mv", read: ndma },
};
