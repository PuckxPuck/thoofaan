"use client";

import { ChevronDown, MapPin } from "lucide-react";
import type { Dictionary } from "@/i18n";
import type { Locale } from "@/i18n/config";
import { ATOLLS, type Atoll, type AtollCode } from "@/lib/atolls";
import { formatDayTime, formatNumber } from "@/lib/format";
import { closestApproach, type TrackSample } from "@/lib/geo";
import type { Alert, AtollConditions } from "@/lib/types";
import { useNow } from "@/hooks/useNow";
import { AlertChip } from "./AlertPanel";
import { ApproachStrip } from "./ApproachStrip";

type Props = {
  atoll: Atoll;
  onChange: (code: AtollCode) => void;
  conditions: AtollConditions | undefined;
  samples: TrackSample[];
  alert: Alert | null;
  locale: Locale;
  t: Dictionary;
};

export function AtollPicker({ value, onChange, t }: { value: AtollCode; onChange: (code: AtollCode) => void; t: Dictionary }) {
  return (
    <label className="relative block">
      <span className="sr-only">{t.atoll.choose}</span>
      <MapPin className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden="true" />
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as AtollCode)}
        className="h-11 w-full appearance-none rounded-lg border border-line-strong bg-surface ps-9 pe-9 text-[15px] font-medium text-ink hover:border-ink-3"
      >
        {ATOLLS.map((a) => (
          <option key={a.code} value={a.code}>
            {a.name} · {a.capital}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute end-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden="true" />
    </label>
  );
}

function Figure({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div>
      <dt className="text-2xs text-ink-3">{label}</dt>
      <dd className="mt-0.5 text-lg font-semibold tracking-tight text-ink tnum ltr-nums">
        {value}
        {unit && <span className="ms-1 text-sm font-normal text-ink-3">{unit}</span>}
      </dd>
    </div>
  );
}

const max = (values: (number | null)[]) => {
  const nums = values.filter((v): v is number => v != null);
  return nums.length ? Math.max(...nums) : null;
};

export function AtollPanel({ atoll, onChange, conditions, samples, alert, locale, t }: Props) {
  const now = useNow();
  const approach = closestApproach(samples, atoll.lat, atoll.lon);
  const approachPassed = approach && now ? approach.time < now - 3_600_000 : false;
  const peakGust = conditions ? max(conditions.hourly.gust) : null;
  const peakWind = conditions ? max(conditions.hourly.wind) : null;
  const rainTotal = conditions ? conditions.hourly.rain.reduce((s, v) => s + (v ?? 0), 0) : null;
  const waves = conditions ? max(conditions.hourly.wave) : null;
  const dash = "–";

  return (
    <article className="rounded-xl border border-line bg-surface">
      <div className="space-y-4 px-4 pt-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-ink">{t.atoll.yours}</h2>
          {alert && <AlertChip level={alert.level} t={t} />}
        </div>
        <AtollPicker value={atoll.code} onChange={onChange} t={t} />

        <div className="rounded-lg bg-storm-soft px-4 py-3">
          <p className="text-2xs font-medium text-storm">{t.atoll.closest}</p>
          {approach ? (
            <p className="mt-1 text-2xl font-semibold tracking-tight text-ink tnum ltr-nums">
              {approachPassed ? t.atoll.passed : formatDayTime(approach.time, locale)}
              <span className="ms-2 text-base font-normal text-ink-2">
                {formatNumber(Math.round(approach.distanceKm / 5) * 5, locale)} {t.common.km}
              </span>
            </p>
          ) : (
            <p className="mt-1 text-sm text-ink-3">{t.common.unavailable}</p>
          )}
        </div>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
          <Figure label={t.atoll.peakGust} value={peakGust != null ? formatNumber(peakGust, locale) : dash} unit={t.common.kmh} />
          <Figure label={t.atoll.peakWind} value={peakWind != null ? formatNumber(peakWind, locale) : dash} unit={t.common.kmh} />
          <Figure label={t.atoll.rain} value={rainTotal != null ? formatNumber(rainTotal, locale) : dash} unit={t.common.mm} />
          <Figure label={t.atoll.waves} value={waves != null ? formatNumber(waves, locale, 1) : dash} unit={t.common.m} />
        </dl>
      </div>

      {conditions && (
        <div className="px-4 pt-5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-2xs text-ink-3">
            <span className="font-medium text-ink-2">{t.atoll.next72}</span>
            <WindLegend t={t} />
          </div>
          <ApproachStrip
            times={conditions.hourly.time}
            gusts={conditions.hourly.gust}
            samples={samples}
            lat={atoll.lat}
            lon={atoll.lon}
            locale={locale}
            label={`${t.atoll.next72}: ${atoll.name}`}
            nowLabel={t.common.now}
          />
        </div>
      )}
      <p className="mt-4 border-t border-line px-4 py-2.5 text-2xs text-ink-3">
        {t.atoll.modelNote}{" "}
        <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer" className="underline hover:text-ink">Weather data by Open-Meteo.com</a>
      </p>
    </article>
  );
}

export function WindLegend({ t }: { t: Dictionary }) {
  const bands = [
    { v: "--wind-1", label: "40+" },
    { v: "--wind-2", label: "62+" },
    { v: "--wind-3", label: "89+" },
    { v: "--wind-4", label: "118+" },
  ];
  return (
    <span className="flex items-center gap-2.5 tnum" dir="ltr">
      <span className="inline-flex items-center gap-1">
        <span className="h-0.5 w-3 bg-storm" aria-hidden="true" />
        {t.atoll.distanceAxis}
      </span>
      {bands.map((b) => (
        <span key={b.v} className="inline-flex items-center gap-1">
          <span className="size-2.5 rounded-sm" style={{ background: `var(${b.v})` }} aria-hidden="true" />
          {b.label}
        </span>
      ))}
      <span>{t.common.kmh}</span>
    </span>
  );
}
