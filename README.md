<p align="center">
  <img src="public/brand/icon-192.png" width="88" alt="Thoofaan" />
</p>

<h1 align="center">Thoofaan</h1>

<p align="center">
  Live tracker for Cyclone Kaani across the Maldives.<br />
  <a href="https://thoofaan.com"><b>thoofaan.com</b></a>
</p>

<p align="center">
  <img src="public/og.png" alt="Thoofaan, Cyclone Kaani live tracker" width="720" />
</p>

## What it shows

| | |
|---|---|
| **Storm** | Live position, strength and movement, the past track and the forecast track with wind reach |
| **Your atoll** | When Kaani comes closest, how close, and the forecast wind on the way |
| **Alerts** | The official MET Maldives alert for each atoll |
| **Map layers** | Meteosat infrared loop, chance of gale-force wind from 51 ECMWF ensemble members, wave height |
| **Official posts** | MET Maldives, NDMA, MNDF, Malé City Council and IMD, from X or straight from their websites |
| **On the ground** | Airport observations, live island and resort cameras, local news, emergency numbers |

In English, ދިވެހި, বাংলা, हिन्दी, සිංහල and नेपाली, so expat workers get it in their own language too.

## How it's built

```
browser ── /api/* ──┬── JTWC, IMD ............ track, intensity, wind radii
                    ├── MET Maldives ......... CAP alerts
                    ├── Open-Meteo ........... forecasts, ensemble, waves
                    ├── EUMETSAT ............. Meteosat-9 infrared frames
                    ├── aviationweather.gov .. METAR observations
                    └── X, agency websites ... official posts
```

Every route fetches upstream, normalises it and caches at the edge. Posts are kept in Workers KV and refreshed by a cron trigger, so the site keeps showing the last good copy when a source goes down.

- Next.js 16 (App Router), Tailwind CSS 4, MapLibre, SWR
- Cloudflare Workers through OpenNext, Workers KV, cron triggers

## Run it

```bash
pnpm install
pnpm dev
```

Deploy to Cloudflare:

```bash
wrangler secret put XFLUX_API_KEY
pnpm run deploy
```

Needs the KV namespace in `wrangler.jsonc`.

## Data and credits

Storm data from JTWC and IMD. Alerts from MET Maldives. Forecasts from [Open-Meteo](https://open-meteo.com). Satellite imagery © EUMETSAT. Basemap from [OpenFreeMap](https://openfreemap.org), © OpenStreetMap contributors. Cameras by SkylineWebcams and the island councils.

The island files in `public/islands` are built by `scripts/islands/build_islands.py`: building footprints from [Google Open Buildings](https://sites.research.google/open-buildings/) (CC BY 4.0) and island outlines from OpenStreetMap, available under the [Open Database License](https://opendatacommons.org/licenses/odbl/).

Not an official warning service. Follow MET Maldives and NDMA for decisions.
