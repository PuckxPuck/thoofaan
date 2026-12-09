// Meteosat-9 SEVIRI 10.8 µm infrared over the Indian Ocean, via EUMETSAT's EUMETView WMS.
export const SAT_BOUNDS = { west: 66, east: 86, south: -3, north: 12 };
export const SAT_CREDIT = "© EUMETSAT, Meteosat-9 infrared";

const EARTH_HALF_CIRCUMFERENCE = 20037508.34;
const mercX = (lon: number) => (lon * EARTH_HALF_CIRCUMFERENCE) / 180;
const mercY = (lat: number) => (Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * EARTH_HALF_CIRCUMFERENCE) / Math.PI;

export function eumetsatFrameUrl(time: string): string {
  const { west, east, south, north } = SAT_BOUNDS;
  const bbox = [mercX(west), mercY(south), mercX(east), mercY(north)].map((v) => v.toFixed(0)).join(",");
  return (
    "https://view.eumetsat.int/geoserver/wms?service=WMS&version=1.3.0&request=GetMap&layers=msg_iodc:ir108&styles=" +
    `&crs=EPSG:3857&bbox=${bbox}&width=800&height=608&format=image/jpeg&time=${encodeURIComponent(time)}`
  );
}

// Served through our edge cache: EUMETSAT renders each frame on request, which takes 1 to 3 seconds.
export const satelliteFrameUrl = (time: string) => `/api/satellite/frame?t=${encodeURIComponent(time)}`;

export const SAT_CORNERS: [[number, number], [number, number], [number, number], [number, number]] = [
  [SAT_BOUNDS.west, SAT_BOUNDS.north],
  [SAT_BOUNDS.east, SAT_BOUNDS.north],
  [SAT_BOUNDS.east, SAT_BOUNDS.south],
  [SAT_BOUNDS.west, SAT_BOUNDS.south],
];
