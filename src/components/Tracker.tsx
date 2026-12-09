"use client";

import { useMemo } from "react";
import { getDictionary } from "@/i18n";
import type { Locale } from "@/i18n/config";
import { useAlerts, useConditions, useNews, useObservations, useStorm } from "@/hooks/useLiveData";
import { useSelectedAtoll } from "@/hooks/useSelectedAtoll";
import { atollByCode, MALE } from "@/lib/atolls";
import { formatDayTime } from "@/lib/format";
import { sampleTrack } from "@/lib/geo";
import { SOURCE_LINKS } from "@/lib/sources";
import { AlertPanel, alertFor } from "./AlertPanel";
import { AtollPanel } from "./AtollPanel";
import { AtollTable } from "./AtollTable";
import { Cameras } from "./Cameras";
import { ErrorBoundary } from "./ErrorBoundary";
import { IslandWind } from "./IslandWind";
import { MapPanel } from "./MapPanel";
import { News } from "./News";
import { Observed } from "./Observed";
import { OfficialPosts } from "./OfficialPosts";
import { Safety } from "./Safety";
import { Section, Unavailable } from "./Section";
import { StormPanel } from "./StormPanel";
import { TopBar } from "./TopBar";

export function Tracker({ locale }: { locale: Locale }) {
  const t = getDictionary(locale);
  const [atollCode, setAtoll] = useSelectedAtoll();
  const atoll = atollByCode(atollCode) ?? MALE;

  const alerts = useAlerts();
  const storm = useStorm();
  const conditions = useConditions();
  const observations = useObservations();
  const news = useNews();

  const samples = useMemo(() => sampleTrack(storm.data?.track ?? []), [storm.data]);
  const atollConditions = conditions.data?.atolls.find((c) => c.code === atoll.code);
  const atollAlert = alerts.data ? alertFor(alerts.data.alerts, atoll.code) : null;
  const lastUpdate = [alerts.data?.fetchedAt, storm.data?.fetchedAt, conditions.data?.fetchedAt].filter(Boolean).sort().at(-1);

  return (
    <>
      <TopBar locale={locale} t={t} atollQuery={`?atoll=${atoll.code}`} />
      <main className="mx-auto max-w-[1280px] space-y-10 px-4 pt-4 pb-16 sm:px-6 sm:pt-6">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-12 lg:gap-6">
          <div className="space-y-4 lg:col-span-5 lg:col-start-8 lg:row-start-1">
            <AlertPanel data={alerts.data} error={Boolean(alerts.error)} atollCode={atoll.code} locale={locale} t={t} />
            <StormPanel data={storm.data} error={Boolean(storm.error)} locale={locale} t={t} />
            <AtollPanel
              atoll={atoll}
              onChange={setAtoll}
              conditions={atollConditions}
              samples={samples}
              alert={atollAlert}
              locale={locale}
              t={t}
            />
          </div>
          <div id="map" className="h-[max(600px,80svh)] scroll-mt-20 sm:h-[600px] lg:sticky lg:top-20 lg:col-span-7 lg:row-start-1 lg:h-[calc(100dvh-7rem)] lg:max-h-[820px]">
            <ErrorBoundary fallback={<Unavailable text={t.common.unavailable} />}>
              <MapPanel storm={storm.data} selected={atoll.code} locale={locale} t={t} />
            </ErrorBoundary>
          </div>
        </div>

        <Section id="observed" title={t.observed.title} meta={t.observed.note}>
          <Observed data={observations.data} locale={locale} t={t} />
        </Section>

        <Section id="atolls" title={t.table.title}>
          <AtollTable
            conditions={conditions.data?.atolls ?? []}
            alerts={alerts.data?.alerts ?? []}
            samples={samples}
            selected={atoll.code}
            onSelect={(code) => {
              setAtoll(code);
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
            locale={locale}
            t={t}
          />
        </Section>

        <ErrorBoundary fallback={<Unavailable text={t.common.unavailable} />}>
          <IslandWind storm={storm.data} samples={samples} locale={locale} t={t} />
        </ErrorBoundary>

        <div id="updates" className="grid scroll-mt-20 grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-12 lg:gap-6">
          <Section id="news" title={t.news.title} className="lg:col-span-7">
            <News data={news.data} locale={locale} t={t} />
          </Section>
          <Section id="posts" title={t.posts.title} className="lg:col-span-5">
            <OfficialPosts locale={locale} t={t} />
          </Section>
        </div>

        <Section id="cameras" title={t.cameras.title}>
          <Cameras samples={samples} locale={locale} t={t} />
        </Section>

        <Section id="safety" title={t.safety.title}>
          <Safety t={t} />
        </Section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto grid max-w-[1280px] gap-6 px-4 py-8 text-sm text-ink-3 sm:px-6 md:grid-cols-2">
          <div className="space-y-2">
            <p className="max-w-prose">{t.footer.disclaimer}</p>
            <p className="max-w-prose">{t.footer.machine}</p>
            {lastUpdate && (
              <p className="tnum">
                {t.common.updated} {formatDayTime(lastUpdate, locale)} MVT
              </p>
            )}
          </div>
          <div>
            <p className="mb-2 font-medium text-ink-2">{t.footer.sources}</p>
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              {SOURCE_LINKS.map((s) => (
                <li key={s.url}>
                  <a href={s.url} target="_blank" rel="noopener noreferrer" className="underline hover:text-ink">
                    {s.name}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </footer>
    </>
  );
}
