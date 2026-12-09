"use client";

import useSWR from "swr";
import type { AlertsPayload, ConditionsPayload, EnsemblePayload, IslandSeaPayload, IslandWindPayload, LivePayload, SatellitePayload, NewsPayload, ObservationsPayload, PostsPayload, StormPayload } from "@/lib/types";

async function fetcher<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} returned ${res.status}`);
  return res.json() as Promise<T>;
}

const MINUTE = 60_000;

function useFeed<T>(url: string | null, refreshMinutes: number) {
  return useSWR<T>(url, fetcher, {
    refreshInterval: refreshMinutes * MINUTE,
    revalidateOnFocus: true,
    keepPreviousData: true,
    errorRetryInterval: 30_000,
  });
}

export const useAlerts = () => useFeed<AlertsPayload>("/api/alerts", 2);
export const useStorm = () => useFeed<StormPayload>("/api/storm", 5);
export const useConditions = () => useFeed<ConditionsPayload>("/api/conditions", 10);
export const useObservations = () => useFeed<ObservationsPayload>("/api/observations", 5);
export const useNews = () => useFeed<NewsPayload>("/api/news", 3);
export const usePosts = (handle: string) => useFeed<PostsPayload>(`/api/posts?handle=${encodeURIComponent(handle)}`, 3);
export const useLiveTv = () => useFeed<LivePayload>("/api/live", 5);
export const useEnsemble = () => useFeed<EnsemblePayload>("/api/ensemble", 30);
export const useSatellite = () => useFeed<SatellitePayload>("/api/satellite", 10);
export const useIslandWind = (slug: string | null) =>
  useFeed<IslandWindPayload>(slug ? `/api/island-wind?slug=${encodeURIComponent(slug)}` : null, 30);
export const useIslandSea = (slug: string | null) =>
  useFeed<IslandSeaPayload>(slug ? `/api/island-sea?slug=${encodeURIComponent(slug)}` : null, 30);
