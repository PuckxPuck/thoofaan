export type AtollCode =
  | "HA" | "HDH" | "SH" | "N" | "R" | "B" | "LH" | "K" | "AA" | "ADH"
  | "V" | "M" | "F" | "DH" | "TH" | "L" | "GA" | "GDH" | "GN" | "S";

export type Atoll = {
  code: AtollCode;
  name: string;
  thaana: string;
  capital: string;
  lat: number;
  lon: number;
};

// Official administrative order. Codes match MET Maldives CAP alert areas.
// Coordinates are the administrative capital island (Open-Meteo geocoding / OpenStreetMap).
export const ATOLLS: Atoll[] = [
  { code: "HA", name: "Haa Alif", thaana: "ހއ", capital: "Dhidhdhoo", lat: 6.8874, lon: 73.114 },
  { code: "HDH", name: "Haa Dhaalu", thaana: "ހދ", capital: "Kulhudhuffushi", lat: 6.6221, lon: 73.07 },
  { code: "SH", name: "Shaviyani", thaana: "ށ", capital: "Funadhoo", lat: 6.1509, lon: 73.2901 },
  { code: "N", name: "Noonu", thaana: "ނ", capital: "Manadhoo", lat: 5.7669, lon: 73.4136 },
  { code: "R", name: "Raa", thaana: "ރ", capital: "Ungoofaaru", lat: 5.6681, lon: 73.0302 },
  { code: "B", name: "Baa", thaana: "ބ", capital: "Eydhafushi", lat: 5.1033, lon: 73.0708 },
  { code: "LH", name: "Lhaviyani", thaana: "ޅ", capital: "Naifaru", lat: 5.4444, lon: 73.3657 },
  { code: "K", name: "Kaafu", thaana: "ކ", capital: "Malé", lat: 4.1752, lon: 73.5092 },
  { code: "AA", name: "Alif Alif", thaana: "އއ", capital: "Rasdhoo", lat: 4.2625, lon: 72.9921 },
  { code: "ADH", name: "Alif Dhaal", thaana: "އދ", capital: "Mahibadhoo", lat: 3.7571, lon: 72.9689 },
  { code: "V", name: "Vaavu", thaana: "ވ", capital: "Felidhoo", lat: 3.4718, lon: 73.547 },
  { code: "M", name: "Meemu", thaana: "މ", capital: "Muli", lat: 2.9217, lon: 73.5811 },
  { code: "F", name: "Faafu", thaana: "ފ", capital: "Nilandhoo", lat: 3.0567, lon: 72.89 },
  { code: "DH", name: "Dhaalu", thaana: "ދ", capital: "Kudahuvadhoo", lat: 2.6707, lon: 72.8944 },
  { code: "TH", name: "Thaa", thaana: "ތ", capital: "Veymandoo", lat: 2.1877, lon: 73.0956 },
  { code: "L", name: "Laamu", thaana: "ލ", capital: "Fonadhoo", lat: 1.8324, lon: 73.5026 },
  { code: "GA", name: "Gaafu Alif", thaana: "ގއ", capital: "Viligili", lat: 0.7591, lon: 73.433 },
  { code: "GDH", name: "Gaafu Dhaalu", thaana: "ގދ", capital: "Thinadhoo", lat: 0.5306, lon: 72.9997 },
  { code: "GN", name: "Fuvahmulah", thaana: "ޏ", capital: "Fuvahmulah", lat: -0.2988, lon: 73.424 },
  { code: "S", name: "Addu", thaana: "ސ", capital: "Hithadhoo", lat: -0.6069, lon: 73.089 },
];

export const MALE = ATOLLS.find((a) => a.code === "K")!;

export function atollByCode(code: string): Atoll | undefined {
  return ATOLLS.find((a) => a.code === code.toUpperCase());
}

// Airports with a live METAR feed (aviationweather.gov), mapped to the nearest atoll.
export const METAR_STATIONS = [
  { icao: "VRMH", name: "Hanimaadhoo", atoll: "HDH" },
  { icao: "VRMM", name: "Velana, Malé", atoll: "K" },
  { icao: "VRMG", name: "Gan, Addu", atoll: "S" },
] as const;
