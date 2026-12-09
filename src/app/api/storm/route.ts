import { fetchJson, fetchText, json } from "@/lib/fetcher";
import { findTcwUrl, findWmoSysId, mergeTrack, parseTcw, parseWmoTrack, type ImdFixes, type JtwcWarning, type WmoInforce, type WmoTc } from "@/lib/stormParse";
import type { StormPayload, StormSource } from "@/lib/types";

const STORM_NAME = "KAANI";
const TTL_SECONDS = 300;

const JTWC_RSS = "https://www.metoc.navy.mil/jtwc/rss/jtwc.rss";
const JTWC_PAGE = "https://www.metoc.navy.mil/jtwc/jtwc.html";
const WMO_INFORCE = "https://severeweather.wmo.int/json/tc_inforce.json";
const WMO_TC = (sysId: string) => `https://severeweather.wmo.int/json/tc_${sysId}.json`;
const WMO_PAGE = "https://severeweather.wmo.int/tc.html";

const BROWSER_HEADERS = { "user-agent": "Mozilla/5.0 (compatible; thoofaan.com storm tracker)" };

// IMD (RSMC New Delhi) analyses, relayed by the WMO Severe Weather Information Centre.
async function imdFixes(): Promise<ImdFixes | null> {
  const inforce = await fetchJson<WmoInforce>(WMO_INFORCE, TTL_SECONDS);
  if (!inforce) return null;
  const sysId = findWmoSysId(inforce, STORM_NAME);
  if (!sysId) return null;
  const tc = await fetchJson<WmoTc>(WMO_TC(sysId), TTL_SECONDS);
  return tc ? parseWmoTrack(tc) : null;
}

async function jtwcForecast(): Promise<JtwcWarning | null> {
  const rss = await fetchText(JTWC_RSS, TTL_SECONDS, { headers: BROWSER_HEADERS });
  if (!rss) return null;
  const tcwUrl = findTcwUrl(rss, STORM_NAME);
  if (!tcwUrl) return null;
  const tcw = await fetchText(tcwUrl, TTL_SECONDS, { headers: BROWSER_HEADERS });
  return tcw ? parseTcw(tcw, STORM_NAME, tcwUrl) : null;
}

export async function GET() {
  const [imd, jtwc] = await Promise.all([imdFixes(), jtwcForecast()]);
  const fetchedAt = new Date().toISOString();

  const merged = mergeTrack(imd, jtwc);
  if (!merged) {
    return json({ ok: false, name: "Kaani", officialCategory: null, current: null, track: [], windRadii: [], motion: null, sources: [], fetchedAt } satisfies StormPayload, 60);
  }

  const sources: StormSource[] = [];
  if (imd) sources.push({ name: "IMD RSMC New Delhi", url: WMO_PAGE, issued: imd.issued, note: "Official classification and past positions, via WMO" });
  if (jtwc) sources.push({ name: `JTWC warning ${jtwc.warning}`, url: jtwc.url ?? JTWC_PAGE, issued: jtwc.issued, note: "Forecast track and gale radius; winds are 1-minute averages" });

  return json(
    {
      ok: true,
      name: "Kaani",
      officialCategory: imd?.category ?? null,
      current: merged.current,
      track: merged.track,
      windRadii: jtwc?.radii ?? [],
      motion: merged.useJtwc ? (jtwc?.motion ?? null) : null,
      sources,
      fetchedAt,
    } satisfies StormPayload,
    TTL_SECONDS,
  );
}
