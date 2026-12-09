import { XMLParser } from "fast-xml-parser";
import { ATOLLS, type AtollCode } from "@/lib/atolls";
import { fetchJson, fetchText, json } from "@/lib/fetcher";
import type { Alert, AlertLevel, AlertsPayload } from "@/lib/types";

// MET Maldives' public CAP feed (listed in the WMO Register of Alerting Authorities, public domain).
// The WMO Severe Weather Information Centre relay is the fallback.
const MMS_RSS = "https://cap.meteorology.gov.mv/rss/alerts";
const MMS_PAGE = "https://cap.meteorology.gov.mv/rss/alerts";
const RECENT_ITEMS = 10;
const WMO_INDEX = "https://severeweather.wmo.int/json/wmo_all_content.json";
const WMO_CAP = (path: string) => `https://severeweather.wmo.int/v2/cap-alerts/${path}`;
const WMO_LIST_PAGE = "https://severeweather.wmo.int/list.html";
const INDEX_TTL = 120;
const CAP_TTL = 3600;
const NO_EXPIRY_HOURS = 24;

const parser = new XMLParser({ ignoreAttributes: true, removeNSPrefix: true, isArray: (name) => ["info", "area", "polygon"].includes(name) });

type CapInfo = {
  language?: string;
  event?: string;
  headline?: string;
  description?: string;
  instruction?: string;
  onset?: string;
  expires?: string;
  web?: string;
  area?: { areaDesc?: string; polygon?: string[] }[];
};
type Cap = { alert?: { identifier?: string; sent?: string; status?: string; msgType?: string; info?: CapInfo[] } };

function levelFrom(text: string): AlertLevel | null {
  const match = text.toLowerCase().match(/\b(red|orange|yellow|white)\b/);
  return (match?.[1] as AlertLevel | undefined) ?? null;
}

function parsePolygon(raw: string): [number, number][] {
  return raw
    .trim()
    .split(/\s+/)
    .map((pair) => pair.split(",").map(Number) as [number, number]);
}

// Ray casting; polygon vertices are [lat, lon] as CAP specifies.
function contains(polygon: [number, number][], lat: number, lon: number): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [yi, xi] = polygon[i];
    const [yj, xj] = polygon[j];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function atollsIn(info: CapInfo): AtollCode[] {
  const polygons = (info.area ?? []).flatMap((a) => a.polygon ?? []).map(parsePolygon);
  if (polygons.length === 0) return [];
  return ATOLLS.filter((a) => polygons.some((p) => contains(p, a.lat, a.lon))).map((a) => a.code);
}

function parseCap(xml: string, url: string): Alert | null {
  try {
    return toAlert(parser.parse(xml) as Cap, url);
  } catch {
    return null;
  }
}

function toAlert(cap: Cap, url: string): Alert | null {
  const alert = cap.alert;
  if (!alert?.identifier || alert.status !== "Actual" || alert.msgType === "Cancel") return null;
  const info = alert.info?.find((i) => i.language?.startsWith("en")) ?? alert.info?.[0];
  if (!info) return null;
  const expiresAt = info.expires ? Date.parse(info.expires) : Date.parse(alert.sent ?? "") + NO_EXPIRY_HOURS * 3_600_000;
  if (!(expiresAt > Date.now())) return null;

  const headline = String(info.headline ?? "").trim();
  const web = info.web && /^https?:\/\//.test(info.web) ? info.web : null;
  return {
    id: alert.identifier,
    // MET names its colour level in the headline ("Cyclone White"); CAP severity follows a different scale.
    level: levelFrom(`${headline} ${info.event ?? ""}`) ?? "white",
    event: String(info.event ?? ""),
    headline,
    description: String(info.description ?? "").replace(/\s+/g, " ").trim(),
    instruction: info.instruction ? String(info.instruction).trim() : null,
    areaText: (info.area ?? []).map((a) => a.areaDesc).filter(Boolean).join(", "),
    atolls: atollsIn(info),
    issued: alert.sent ?? "",
    onset: info.onset ?? null,
    expires: info.expires ?? null,
    link: web ?? url,
  };
}

async function fromMms(): Promise<Alert[] | null> {
  const rss = await fetchText(MMS_RSS, INDEX_TTL);
  if (!rss) return null;
  const links = [...rss.matchAll(/<link>(https:\/\/cap\.meteorology\.gov\.mv\/rss\/alerts\/\d+)<\/link>/g)]
    .map((m) => m[1])
    .slice(0, RECENT_ITEMS);
  const alerts = await Promise.all(
    links.map(async (url) => {
      const xml = await fetchText(url, CAP_TTL);
      return xml === null ? undefined : parseCap(xml, url);
    }),
  );
  // A feed we cannot read must never look like "no alerts": signal failure so the relay is tried.
  if (links.length === 0 && !rss.includes("<channel>")) return null;
  if (links.length > 0 && alerts.every((a) => a === undefined)) return null;
  return alerts.filter((a): a is Alert => a != null);
}

async function fromWmo(): Promise<Alert[] | null> {
  const index = await fetchJson<{ data: string }>(WMO_INDEX, INDEX_TTL);
  if (!index) return null;
  const paths = [...new Set([...index.data.matchAll(/getDetail\('(?:url|capURL)','(mv-met-[a-z]+\/[^']+\.xml)'/g)].map((m) => m[1]))];
  const alerts = await Promise.all(
    paths.map(async (path) => {
      const xml = await fetchText(WMO_CAP(path), CAP_TTL);
      return xml === null ? undefined : parseCap(xml, WMO_CAP(path));
    }),
  );
  if (paths.length > 0 && alerts.every((a) => a === undefined)) return null;
  return alerts.filter((a): a is Alert => a != null);
}

export async function GET() {
  const fetchedAt = new Date().toISOString();
  const mms = await fromMms();
  const alerts = mms ?? (await fromWmo());
  if (!alerts) {
    return json({ ok: false, alerts: [], source: MMS_PAGE, fetchedAt } satisfies AlertsPayload, 60);
  }

  const unique = [...new Map(alerts.map((a) => [a.id, a])).values()].sort((a, b) => b.issued.localeCompare(a.issued));
  return json({ ok: true, alerts: unique, source: mms ? MMS_PAGE : WMO_LIST_PAGE, fetchedAt } satisfies AlertsPayload, INDEX_TTL);
}
