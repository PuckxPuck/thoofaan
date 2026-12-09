import type { AtollCode } from "./atolls";

export type AtollConditions = {
  code: AtollCode;
  current: { time: string; wind: number; gust: number; direction: number; pressure: number; rain: number };
  hourly: {
    time: string[];
    wind: number[];
    gust: number[];
    rain: number[];
    pressure: number[];
    wave: (number | null)[];
  };
};

export type ConditionsPayload = { ok: boolean; atolls: AtollConditions[]; fetchedAt: string };

export type Observation = {
  icao: string;
  name: string;
  atoll: AtollCode;
  observedAt: string;
  windDir: number | null;
  windKmh: number | null;
  gustKmh: number | null;
  pressure: number | null;
  tempC: number | null;
  visibility: string | null;
  raw: string;
};

export type ObservationsPayload = { ok: boolean; stations: Observation[]; fetchedAt: string };

export type AlertLevel = "white" | "yellow" | "orange" | "red";

export type Alert = {
  id: string;
  level: AlertLevel;
  event: string;
  headline: string;
  description: string;
  instruction: string | null;
  areaText: string;
  atolls: AtollCode[];
  issued: string;
  onset: string | null;
  expires: string | null;
  link: string | null;
  dv?: { headline: string; description: string; areaText: string };
};

export type AlertsPayload = { ok: boolean; alerts: Alert[]; source: string; fetchedAt: string };

export type TrackPoint = {
  time: string;
  lat: number;
  lon: number;
  windKt: number | null;
  pressure: number | null;
  kind: "past" | "current" | "forecast";
};

export type WindRadius = {
  time: string;
  lat: number;
  lon: number;
  thresholdKt: 34 | 50 | 64;
  // Farthest extent of winds at this threshold in each quadrant, in km.
  quadrantsKm: { ne: number; se: number; sw: number; nw: number };
};

export type StormSource = { name: string; url: string; issued: string | null; note: string };

export type StormPayload = {
  ok: boolean;
  name: string;
  officialCategory: string | null;
  current: (TrackPoint & { source: string }) | null;
  track: TrackPoint[];
  windRadii: WindRadius[];
  // Reported storm motion from the agency that supplied `current`.
  motion: { headingDeg: number; speedKmh: number } | null;
  sources: StormSource[];
  fetchedAt: string;
};

export type NewsItem = { id: string; title: string; url: string; source: string; published: string; lang: "en" | "dv" };

export type NewsPayload = { ok: boolean; items: NewsItem[]; fetchedAt: string };

export type PostImage = { url: string; width: number; height: number; alt: string | null };

export type SocialPost = { id: string; url: string; text: string; published: string; repostOf: string | null; images: PostImage[] };

export type PostsPayload = {
  ok: boolean;
  handle: string;
  posts: SocialPost[];
  // Where the posts came from: X itself, or the agency's website when X refuses our server.
  via: "x" | "site" | null;
  siteName: string | null;
  fetchedAt: string;
};

export type LivePayload = { channels: { channelId: string; videoId: string | null }[]; fetchedAt: string };

export type AtollEnsemble = { code: AtollCode; galeChance: number; stormChance: number; firstGale: string | null };
export type EnsemblePayload = { ok: boolean; members: number; atolls: AtollEnsemble[]; fetchedAt: string };

export type SatellitePayload = { ok: boolean; frames: string[]; fetchedAt: string };

export type IslandMeta = { slug: string; name: string; nameDv: string; atoll: AtollCode; lat: number; lon: number; buildingCount: number };
export type IslandIndex = { sources: { buildings: string; outlines: string; heights: string }; islands: IslandMeta[] };
export type IslandShape = Omit<IslandMeta, "buildingCount"> & {
  bounds: [number, number, number, number];
  outline: [number, number][];
  buildings: { h: number; ring: [number, number][] }[];
};
// dirDeg: meteorological, the direction the wind blows FROM, degrees clockwise from north.
export type WindHour = { time: string; speedKmh: number; gustKmh: number | null; dirDeg: number };
export type ModelSeries = { model: string; label: string; hours: WindHour[] };
export type IslandWindPayload = { ok: boolean; slug: string; models: ModelSeries[]; fetchedAt: string };
export type StormWindHour = WindHour & { distanceKm: number };
// Directions are where the waves come FROM, degrees clockwise from north. seaLevelM is relative to global mean sea level.
export type SeaHour = {
  time: string;
  seaLevelM: number | null;
  waveM: number | null;
  wavePeriodS: number | null;
  waveFromDeg: number | null;
  swellM: number | null;
  swellPeriodS: number | null;
  swellFromDeg: number | null;
  windWaveM: number | null;
};
export type IslandSeaPayload = { ok: boolean; slug: string; hours: SeaHour[]; fetchedAt: string };
