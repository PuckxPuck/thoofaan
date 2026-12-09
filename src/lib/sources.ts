import type { AtollCode } from "./atolls";

// Curated, verified reference data. Every entry links to the publisher.

// Verified on ndma.gov.mv, mndf.gov.mv and police.gov.mv, 9 Dec 2026.
// Ambulance is left to 911: NDMA and other listings disagree on the short code.
export const EMERGENCY_NUMBERS = [
  { label: "Emergency (police, ambulance, fire, coast guard)", number: "911" },
  { label: "NDMA disaster hotline", number: "115" },
  { label: "Coast Guard (MNDF)", number: "191" },
  { label: "Fire and rescue (MNDF)", number: "118" },
  { label: "Police", number: "119" },
  { label: "Maldivian Red Crescent", number: "1425" },
] as const;

export type Camera = { title: string; place: string; youtubeId: string; publisher: string; publisherUrl: string };

export const CAMERAS: Camera[] = [
  { title: "Fish market", place: "Fuvahmulah", youtubeId: "GW5qgbT80oA", publisher: "Fuvahmulah City Council", publisherUrl: "https://fuvahmulah.gov.mv/en/media/city-cam/1mh2Ty9yJPxvJ1hkyFsUsg" },
  { title: "Genmiskih Magu", place: "Fuvahmulah", youtubeId: "dJ3lcom_xk8", publisher: "Fuvahmulah City Council", publisherUrl: "https://fuvahmulah.gov.mv/en/media/city-cam/1mh2Ty9yJPxvJ1hkyFsUsg" },
  { title: "Genmiskih Fanno", place: "Fuvahmulah", youtubeId: "HMmVUTWDN3s", publisher: "Fuvahmulah City Council", publisherUrl: "https://fuvahmulah.gov.mv/en/media/city-cam/1mh2Ty9yJPxvJ1hkyFsUsg" },
];

// SkylineWebcams' own embed: a live snapshot linking to the stream page. Their terms allow it unmodified.
export type ResortCam = { embedId: number; name: string; atoll: AtollCode; url: string };

const SKYLINE = "https://www.skylinewebcams.com/en/webcam/maldives";

export const RESORT_CAMS: ResortCam[] = [
  { embedId: 4009, name: "Hard Rock Hotel, Akasdhoo", atoll: "K", url: `${SKYLINE}/south-male-atoll/akasdhoo/maldives.html` },
  { embedId: 1323, name: "Eh'mafushi", atoll: "K", url: `${SKYLINE}/south-male-atoll/eh-mafushi/eh-mafushi.html` },
  { embedId: 6043, name: "Anantara surf break, Veligandu Huraa", atoll: "K", url: `${SKYLINE}/south-male-atoll/veligandu-huraa/surf-anantara-veli.html` },
  { embedId: 814, name: "Meeru Island", atoll: "K", url: `${SKYLINE}/north-male-atoll/meerufenfushi/meeru-island-beach.html` },
  { embedId: 4169, name: "Nika Island", atoll: "AA", url: `${SKYLINE}/alif-alif-atoll/kudafolhudhoo/kudafolhudhoo-nika-island.html` },
  { embedId: 1066, name: "Veligandu Island", atoll: "AA", url: `${SKYLINE}/alif-alif-atoll/male/veligandu-island-resort.html` },
  { embedId: 5886, name: "Mercure Kooddoo", atoll: "GA", url: `${SKYLINE}/gaafu-alif-atoll/kooddoo/kooddoo-maldives.html` },
  { embedId: 5756, name: "Pullman Maamutaa", atoll: "GA", url: `${SKYLINE}/gaafu-alif-atoll/maamutaa-island/maamutaa-island.html` },
  { embedId: 4368, name: "Robinson Funamadua", atoll: "GA", url: `${SKYLINE}/gaafu-alif-atoll/funamadua/robinson-maldives-funamadua.html` },
  { embedId: 914, name: "Amilla Fushi", atoll: "B", url: `${SKYLINE}/baa-atoll/amilla-fushi/amilla-fushi.html` },
  { embedId: 6033, name: "Faarufushi", atoll: "R", url: `${SKYLINE}/raa-atoll/faarufushi-island/faarufushi.html` },
  { embedId: 989, name: "Kuredu", atoll: "LH", url: `${SKYLINE}/lhaviyani-atoll/kurendhoo/kuredu-island.html` },
  { embedId: 4304, name: "Robinson Noonu", atoll: "N", url: `${SKYLINE}/noonu-atoll/manadhoo/robinson-maldives.html` },
  { embedId: 5668, name: "Hanimaadhoo", atoll: "HDH", url: `${SKYLINE}/haa-dhaalu-atoll/hanimaadhoo/hanimaadhoo-maldives.html` },
  { embedId: 1304, name: "Dhonakulhi", atoll: "HA", url: `${SKYLINE}/haa-alif-atoll/dhonakulhi-island/dhonakulhi-island.html` },
];

export type OfficialAccount = { name: string; handle: string; role: string };

export const OFFICIAL_ACCOUNTS: OfficialAccount[] = [
  { name: "MET Maldives", handle: "MetMaldives", role: "Maldives Meteorological Service" },
  { name: "NDMA", handle: "NDMAmv", role: "National Disaster Management Authority" },
  { name: "MNDF", handle: "MNDF_Official", role: "Maldives National Defence Force" },
  { name: "Malé City Council", handle: "MaleCitymv", role: "Malé City Council" },
  { name: "IMD", handle: "Indiametdept", role: "India Meteorological Department" },
];

export type LiveChannel = { name: string; channelId: string; url: string };

export const LIVE_TV: LiveChannel[] = [
  { name: "PSM News", channelId: "UCPbslqG3viZRaA8ARsk6yBg", url: "https://psm.mv/brands/psm-news" },
  { name: "TVM", channelId: "UCbWfrfQHUQGfKZwE42P22mQ", url: "https://psm.mv/brands/tvm" },
];

export const SOURCE_LINKS = [
  { name: "MET Maldives CAP alerts", url: "https://cap.meteorology.gov.mv/rss/alerts" },
  { name: "WMO Severe Weather Information Centre", url: "https://severeweather.wmo.int/" },
  { name: "IMD RSMC New Delhi", url: "https://rsmcnewdelhi.imd.gov.in/" },
  { name: "JTWC", url: "https://www.metoc.navy.mil/jtwc/rss/jtwc.rss" },
  { name: "NDMA", url: "https://ndma.gov.mv/" },
  { name: "Open-Meteo (CC BY 4.0)", url: "https://open-meteo.com/" },
  { name: "aviationweather.gov METAR", url: "https://aviationweather.gov/" },
  { name: "OpenFreeMap, OpenStreetMap contributors", url: "https://openfreemap.org/" },
  { name: "Windy", url: "https://www.windy.com/" },
];
