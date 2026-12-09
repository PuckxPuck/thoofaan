"use client";

import { Play } from "lucide-react";
import { useState } from "react";
import { useLiveTv } from "@/hooks/useLiveData";
import type { Dictionary } from "@/i18n";
import type { Locale } from "@/i18n/config";
import { atollByCode } from "@/lib/atolls";
import { formatNumber } from "@/lib/format";
import { closestApproach, type TrackSample } from "@/lib/geo";
import { CAMERAS, LIVE_TV, RESORT_CAMS, type Camera, type LiveChannel } from "@/lib/sources";

function CameraTile({ cam, t }: { cam: Camera; t: Dictionary }) {
  const [playing, setPlaying] = useState(false);

  return (
    <figure className="m-0 min-w-0">
      <div className="relative aspect-video overflow-hidden rounded-xl border border-line bg-surface-2">
        {playing ? (
          <iframe
            className="absolute inset-0 h-full w-full"
            src={`https://www.youtube-nocookie.com/embed/${cam.youtubeId}?autoplay=1&mute=1&playsinline=1`}
            title={`${cam.title}, ${cam.place}`}
            allow="autoplay; encrypted-media; picture-in-picture"
            allowFullScreen
          />
        ) : (
          <button type="button" onClick={() => setPlaying(true)} className="group absolute inset-0 h-full w-full">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`https://i.ytimg.com/vi/${cam.youtubeId}/hqdefault_live.jpg`}
              alt=""
              loading="lazy"
              className="h-full w-full object-cover"
            />
            <span className="absolute inset-x-0 bottom-0 flex items-center gap-2 bg-black/55 px-3 py-2 text-sm font-medium text-white">
              <Play className="size-4 fill-current" aria-hidden="true" />
              {t.cameras.play}
            </span>
          </button>
        )}
      </div>
      <figcaption className="mt-2 flex items-baseline justify-between gap-2 text-sm">
        <span className="min-w-0 font-medium text-ink">
          {cam.title}, {cam.place}
        </span>
        <a href={cam.publisherUrl} target="_blank" rel="noopener noreferrer" className="shrink-0 text-2xs text-ink-3 underline hover:text-ink">
          {cam.publisher}
        </a>
      </figcaption>
    </figure>
  );
}

function LiveTvTile({ channel, videoId, t }: { channel: LiveChannel; videoId: string; t: Dictionary }) {
  const [playing, setPlaying] = useState(false);
  return (
    <figure className="m-0 min-w-0">
      <div className="relative aspect-video overflow-hidden rounded-xl border border-line bg-surface-2">
        {playing ? (
          <iframe
            className="absolute inset-0 h-full w-full"
            src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&mute=1&playsinline=1`}
            title={channel.name}
            allow="autoplay; encrypted-media; picture-in-picture"
            allowFullScreen
          />
        ) : (
          <button type="button" onClick={() => setPlaying(true)} className="absolute inset-0 flex h-full w-full flex-col items-center justify-center gap-2 text-ink hover:bg-line/40">
            <span className="text-xl font-semibold tracking-tight">{channel.name}</span>
            <span className="inline-flex items-center gap-2 rounded-full bg-ink px-3 py-1.5 text-sm font-medium text-bg">
              <Play className="size-4 fill-current" aria-hidden="true" />
              {t.cameras.play}
            </span>
          </button>
        )}
      </div>
      <figcaption className="mt-2 flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium text-ink">{channel.name} Live</span>
        <a href={channel.url} target="_blank" rel="noopener noreferrer" className="text-2xs text-ink-3 underline hover:text-ink">PSM</a>
      </figcaption>
    </figure>
  );
}

function ResortCams({ samples, locale, t }: { samples: TrackSample[]; locale: Locale; t: Dictionary }) {
  const cams = RESORT_CAMS.map((cam) => {
    const atoll = atollByCode(cam.atoll);
    const approach = atoll ? closestApproach(samples, atoll.lat, atoll.lon) : null;
    return { ...cam, atollName: atoll?.name ?? "", distanceKm: approach?.distanceKm ?? null };
  }).sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));

  return (
    <div className="mt-8">
      <h3 className="text-base font-semibold text-ink">{t.cameras.resorts}</h3>
      <p className="mt-1 text-2xs text-ink-3">{t.cameras.resortsNote}</p>
      <div className="mt-3 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {cams.map((cam) => (
          <figure key={cam.embedId} className="m-0 min-w-0">
            <div className="overflow-hidden rounded-xl border border-line bg-surface-2 [&_img]:aspect-video [&_img]:h-auto [&_img]:w-full [&_img]:object-cover">
              {/* SkylineWebcams embed code, unmodified as their terms require. */}
              <a href={cam.url} target="_blank">
                {/* eslint-disable-next-line @next/next/no-img-element -- third-party embed snapshot */}
                <img src={`https://embed.skylinewebcams.com/img/${cam.embedId}.jpg`} alt={cam.name} />
              </a>
            </div>
            <figcaption className="mt-2 flex items-baseline justify-between gap-2 text-sm">
              <span className="min-w-0">
                <span className="block font-medium text-ink">{cam.name}</span>
                <span className="block text-2xs text-ink-3">{cam.atollName}</span>
              </span>
              {cam.distanceKm != null && (
                <span className="shrink-0 text-end text-2xs text-ink-3 tnum">
                  {t.cameras.nearest}
                  <span className="block text-sm font-medium text-ink-2">
                    {formatNumber(Math.round(cam.distanceKm / 10) * 10, locale)} {t.common.km}
                  </span>
                </span>
              )}
            </figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}

export function Cameras({ samples, locale, t }: { samples: TrackSample[]; locale: Locale; t: Dictionary }) {
  const { data: live } = useLiveTv();
  return (
    <div>
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {CAMERAS.map((cam) => (
          <CameraTile key={cam.youtubeId} cam={cam} t={t} />
        ))}
        {LIVE_TV.map((channel) => {
          // Only channels broadcasting right now get a tile; an idle channel embed shows an error.
          const videoId = live?.channels.find((c) => c.channelId === channel.channelId)?.videoId;
          return videoId ? <LiveTvTile key={channel.channelId} channel={channel} videoId={videoId} t={t} /> : null;
        })}
      </div>
      <p className="mt-2 text-2xs text-ink-3">{t.cameras.note}</p>
      <ResortCams samples={samples} locale={locale} t={t} />
    </div>
  );
}
