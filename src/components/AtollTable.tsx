"use client";

import type { Dictionary } from "@/i18n";
import type { Locale } from "@/i18n/config";
import { ATOLLS, type AtollCode } from "@/lib/atolls";
import { formatDayTime, formatNumber } from "@/lib/format";
import { closestApproach, type TrackSample } from "@/lib/geo";
import type { Alert, AtollConditions } from "@/lib/types";
import { AlertChip, alertFor } from "./AlertPanel";
import { ApproachStrip } from "./ApproachStrip";

type Props = {
  conditions: AtollConditions[];
  alerts: Alert[];
  samples: TrackSample[];
  selected: AtollCode;
  onSelect: (code: AtollCode) => void;
  locale: Locale;
  t: Dictionary;
};

export function AtollTable({ conditions, alerts, samples, selected, onSelect, locale, t }: Props) {
  const rows = ATOLLS.map((atoll) => {
    const c = conditions.find((x) => x.code === atoll.code);
    const approach = closestApproach(samples, atoll.lat, atoll.lon);
    const peakGust = c ? Math.max(...c.hourly.gust) : null;
    return { atoll, c, approach, peakGust, alert: alertFor(alerts, atoll.code) };
  });

  return (
    <>
    <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface sm:hidden">
      {rows.map(({ atoll, c, approach, peakGust, alert }) => (
        <li key={atoll.code} className={atoll.code === selected ? "bg-surface-2" : ""}>
          <button type="button" onClick={() => onSelect(atoll.code)} className="block w-full px-4 pt-3 pb-2 text-start">
            <span className="flex items-baseline justify-between gap-3">
              <span className="min-w-0">
                <span className="block font-medium text-ink">{atoll.name}</span>
                <span className="block text-2xs text-ink-3">{atoll.capital}</span>
              </span>
              {alert && <AlertChip level={alert.level} t={t} />}
            </span>
            <span className="mt-2 grid grid-cols-2 gap-3 text-2xs text-ink-3">
              <span>
                {t.table.peak}
                <span className="block text-base font-semibold text-ink tnum">
                  {peakGust != null ? formatNumber(peakGust, locale) : "–"} <span className="text-2xs font-normal text-ink-3">{t.common.kmh}</span>
                </span>
              </span>
              <span>
                {t.table.eta}
                <span className="block text-sm text-ink-2 tnum">
                  {approach ? `${formatDayTime(approach.time, locale)} · ${formatNumber(Math.round(approach.distanceKm / 5) * 5, locale)} ${t.common.km}` : "–"}
                </span>
              </span>
            </span>
          </button>
          {c && (
            <div className="px-4 pb-3">
                <ApproachStrip
                  compact
                  times={c.hourly.time}
                  gusts={c.hourly.gust}
                  samples={samples}
                  lat={atoll.lat}
                  lon={atoll.lon}
                  locale={locale}
                  label={`${t.atoll.next72}: ${atoll.name}`}
                  nowLabel={t.common.now}
                />
            </div>
          )}
        </li>
      ))}
    </ul>
    <div className="hidden overflow-x-auto rounded-xl border border-line bg-surface sm:block">
      <table className="w-full min-w-[640px] border-collapse text-sm">
        <thead>
          <tr className="border-b border-line text-start text-2xs text-ink-3">
            <th scope="col" className="px-4 py-2.5 text-start font-medium">{t.table.atoll}</th>
            <th scope="col" className="px-2 py-2.5 text-start font-medium">{t.table.alert}</th>
            <th scope="col" className="px-2 py-2.5 text-end font-medium">{t.table.windNow}</th>
            <th scope="col" className="px-2 py-2.5 text-end font-medium">{t.table.peak}</th>
            <th scope="col" className="px-2 py-2.5 text-start font-medium">{t.table.eta}</th>
            <th scope="col" className="w-[30%] px-4 py-2.5 text-start font-medium">{t.atoll.next72}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ atoll, c, approach, peakGust, alert }) => (
            <tr
              key={atoll.code}
              className={`border-b border-line last:border-0 hover:bg-surface-2 ${atoll.code === selected ? "bg-surface-2" : ""}`}
            >
              <th scope="row" className="px-4 py-2 text-start font-medium">
                <button type="button" onClick={() => onSelect(atoll.code)} className="text-start hover:underline">
                  {atoll.name}
                  <span className="block text-2xs font-normal text-ink-3">{atoll.capital}</span>
                </button>
              </th>
              <td className="px-2 py-2">{alert ? <AlertChip level={alert.level} t={t} /> : <span className="text-ink-3">–</span>}</td>
              <td className="px-2 py-2 text-end tnum">{c ? formatNumber(c.current.wind, locale) : "–"}</td>
              <td className="px-2 py-2 text-end font-semibold tnum">{peakGust != null ? formatNumber(peakGust, locale) : "–"}</td>
              <td className="px-2 py-2 text-ink-2 tnum whitespace-nowrap">
                {approach ? (
                  <>
                    {formatDayTime(approach.time, locale)}
                    <span className="block text-2xs text-ink-3">{formatNumber(Math.round(approach.distanceKm / 5) * 5, locale)} {t.common.km}</span>
                  </>
                ) : (
                  "–"
                )}
              </td>
              <td className="px-4 py-2">
                {c && (
                  <ApproachStrip
                    compact
                    times={c.hourly.time}
                    gusts={c.hourly.gust}
                    samples={samples}
                    lat={atoll.lat}
                    lon={atoll.lon}
                    locale={locale}
                    label={`${t.atoll.next72}: ${atoll.name}`}
                    nowLabel={t.common.now}
                  />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    </>
  );
}
