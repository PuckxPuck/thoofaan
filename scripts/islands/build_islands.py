"""Build per-island building and outline files for the wind simulation.

Buildings: Google Open Buildings v3 (CC BY 4.0). Outlines and names: OpenStreetMap (ODbL).
Run: python3 -m venv .venv && .venv/bin/pip install shapely && .venv/bin/python scripts/islands/build_islands.py
"""
import csv
import gzip
import json
import math
import sys
import unicodedata
import urllib.parse
import urllib.request
from pathlib import Path

from shapely.geometry import LineString, Point, Polygon, mapping
from shapely.ops import polygonize, unary_union
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / ".cache" / "islands"
OUT = ROOT / "public" / "islands"
BBOX = (1.7, 72.6, 4.3, 73.85)  # south, west, north, east
GOOGLE_TILES = ["3b3", "3b5"]  # S2 level-4 cells covering the area
MIN_CONFIDENCE = 0.7
SIMPLIFY_M = 0.6
DEFAULT_HEIGHT_M = 4.0
USER_AGENT = "thoofaan-island-pipeline"
OVERPASS = "https://overpass-api.de/api/interpreter"

# Inhabited islands in the atolls with the highest gale chance from Kaani, keyed by OSM English name.
# A (name, lat) pair disambiguates islands that share a name across atolls.
ISLANDS = {
    "L": ["Gan", "Fonadhoo", "Isdhoo", "Maavah", "Dhanbidhoo", "Maamendhoo", "Maabaidhoo", "Kunahandhoo", ("Hithadhoo", 1.797), ("Mandoo", 2.012)],
    "TH": [("Guraidhoo", 2.325), "Veymandoo", "Vilufushi", "Thimarafushi", "Madifushi", "Hirilandhoo", "Kinbidhoo", "Dhiyamigili",
           "Kandoodhoo", ("Omadhoo", 2.168), "Gaadhiffushi", "Burunee", "Vandhoo"],
    "DH": ["Kudahuvadhoo", "Hulhudheli", "Maaenboodhoo", ("Meedhoo", 2.998), "Rinbudhoo", "Bandidhoo"],
    "F": ["Nilandhoo", "Bileddhoo", "Magoodhoo", "Feeali", "Dharanboodhoo"],
    "M": ["Mulah", "Muli", "Kolhufushi", "Dhiggaru", "Naalaafushi", "Maduvvaree", "Veyvah", "Raimmandhoo"],
    "V": ["Felidhoo", "Keyodhoo", ("Thinadhoo", 3.488), "Rakeedhoo", "Fulidhoo"],
}
# Islands with no named place outline in OSM: found by a point on land, from place outlines or the coastline.
# name: (lat, lon, Dhivehi name)
ISLANDS_BY_POINT = {
    "K": {"Malé": (4.1755, 73.5093, "މާލެ"), "Hulhumalé": (4.2140, 73.5400, "ހުޅުމާލެ"), "Villimalé": (4.1732, 73.4852, "ވިލިމާލެ")},
}
DISPLAY_NAMES = {"Mandoo": "Mundoo", "Burunee": "Buruni", "Maduvvaree": "Maduvvari"}


def fetch(url: str, path: Path, data: bytes | None = None) -> Path:
    if path.exists():
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(url, data=data, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=300) as res:
        body = res.read()
    # Overpass reports some failures as an HTML page with status 200; never cache those.
    if path.suffix == ".json" and not body.lstrip().startswith(b"{"):
        sys.exit(f"not JSON from {url}: {body[:200]!r}")
    path.write_bytes(body)
    return path


def load_island_outlines() -> list[tuple[dict, Polygon]]:
    s, w, n, e = BBOX
    query = f'[out:json][timeout:180];(way["place"~"island|islet"]({s},{w},{n},{e});relation["place"~"island|islet"]({s},{w},{n},{e}););out geom tags;'
    path = fetch(OVERPASS, CACHE / "osm_islands.json", urllib.parse.urlencode({"data": query}).encode())
    outlines = []
    for el in json.loads(path.read_text())["elements"]:
        if el["type"] == "way" and len(el.get("geometry", [])) >= 4:
            geom = Polygon([(p["lon"], p["lat"]) for p in el["geometry"]])
        elif el["type"] == "relation":
            lines = [LineString([(p["lon"], p["lat"]) for p in m["geometry"]]) for m in el.get("members", []) if m.get("role") == "outer" and m.get("geometry")]
            geom = unary_union(list(polygonize(unary_union(lines))))
        else:
            continue
        geom = geom if geom.is_valid else geom.buffer(0)
        if not geom.is_empty and geom.area > 0:
            outlines.append((el["tags"], geom))
    return outlines


def load_coastline_polygons() -> list[Polygon]:
    points = [p for group in ISLANDS_BY_POINT.values() for p in group.values()]
    s, w = min(p[0] for p in points) - 0.05, min(p[1] for p in points) - 0.05
    n, e = max(p[0] for p in points) + 0.05, max(p[1] for p in points) + 0.05
    query = f'[out:json][timeout:120];way["natural"="coastline"]({s},{w},{n},{e});out geom;'
    path = fetch(OVERPASS, CACHE / "osm_coastline_k.json", urllib.parse.urlencode({"data": query}).encode())
    lines = [LineString([(p["lon"], p["lat"]) for p in el["geometry"]]) for el in json.loads(path.read_text())["elements"] if len(el.get("geometry", [])) >= 2]
    return list(polygonize(unary_union(lines)))


def pick_by_point(outlines, coast, lat, lon):
    point = Point(lon, lat)
    candidates = [g for _, g in outlines if g.contains(point)] + [g for g in coast if g.contains(point)]
    if not candidates:
        sys.exit(f"no outline contains {lat},{lon}")
    return min(candidates, key=lambda g: g.area)


def pick(outlines, name, lat):
    matches = [(t, g) for t, g in outlines if (t.get("name:en") or t.get("name")) == name]
    if lat is not None:
        matches = [m for m in matches if abs(m[1].centroid.y - lat) < 0.01]
    if not matches:
        sys.exit(f"island not found: {name} {lat or ''}")
    return max(matches, key=lambda m: m[1].area)


def to_local(lon0: float, lat0: float):
    kx = 111_320 * math.cos(math.radians(lat0))
    ky = 110_574
    return lambda lon, lat: ((lon - lon0) * kx, (lat - lat0) * ky)


def ring_local(poly: Polygon, project) -> list[list[float]]:
    return [[round(x, 1), round(y, 1)] for x, y in (project(lon, lat) for lon, lat in poly.exterior.coords)]


def main() -> None:
    outlines = load_island_outlines()
    chosen = []
    for atoll, names in ISLANDS.items():
        for entry in names:
            name, lat = entry if isinstance(entry, tuple) else (entry, None)
            tags, geom = pick(outlines, name, lat)
            chosen.append({"atoll": atoll, "name": DISPLAY_NAMES.get(name, name), "tags": tags, "geom": geom, "buildings": []})
    coast = load_coastline_polygons()
    for atoll, group in ISLANDS_BY_POINT.items():
        for name, (lat, lon, name_dv) in group.items():
            geom = pick_by_point(outlines, coast, lat, lon)
            chosen.append({"atoll": atoll, "name": name, "tags": {"name:dv": name_dv}, "geom": geom, "buildings": []})

    tree = STRtree([c["geom"] for c in chosen])
    for tile in GOOGLE_TILES:
        path = fetch(f"https://storage.googleapis.com/open-buildings-data/v3/polygons_s2_level_4_gzip/{tile}_buildings.csv.gz", CACHE / f"{tile}.csv.gz")
        csv.field_size_limit(10**9)
        with gzip.open(path, "rt") as f:
            for row in csv.DictReader(f):
                if float(row["confidence"]) < MIN_CONFIDENCE:
                    continue
                centre = Point(float(row["longitude"]), float(row["latitude"]))
                for i in tree.query(centre):
                    if chosen[i]["geom"].contains(centre):
                        chosen[i]["buildings"].append(row["geometry"])
                        break

    from shapely import wkt

    OUT.mkdir(parents=True, exist_ok=True)
    index = []
    for c in chosen:
        centroid = c["geom"].centroid
        project = to_local(centroid.x, centroid.y)
        outline = c["geom"] if c["geom"].geom_type == "Polygon" else max(c["geom"].geoms, key=lambda g: g.area)
        outline_local = Polygon(ring_local(outline, project)).simplify(SIMPLIFY_M)
        buildings = []
        for text in c["buildings"]:
            footprint = wkt.loads(text)
            if footprint.geom_type == "MultiPolygon":
                footprint = max(footprint.geoms, key=lambda g: g.area)
            if footprint.geom_type != "Polygon":
                continue
            poly = Polygon(ring_local(footprint, project)).simplify(SIMPLIFY_M)
            if poly.is_valid and poly.area >= 6:
                buildings.append({"h": DEFAULT_HEIGHT_M, "ring": [[round(x, 1), round(y, 1)] for x, y in poly.exterior.coords]})
        ascii_name = unicodedata.normalize("NFKD", c["name"]).encode("ascii", "ignore").decode()
        slug = f"{c['atoll'].lower()}-{ascii_name.lower()}"
        minx, miny, maxx, maxy = outline_local.bounds
        doc = {
            "slug": slug,
            "name": c["name"],
            "nameDv": c["tags"].get("name:dv", ""),
            "atoll": c["atoll"],
            "lat": round(centroid.y, 6),
            "lon": round(centroid.x, 6),
            "bounds": [round(minx, 1), round(miny, 1), round(maxx, 1), round(maxy, 1)],
            "outline": [[round(x, 1), round(y, 1)] for x, y in outline_local.exterior.coords],
            "buildings": buildings,
        }
        (OUT / f"{slug}.json").write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")))
        index.append({k: doc[k] for k in ("slug", "name", "nameDv", "atoll", "lat", "lon")} | {"buildingCount": len(buildings)})
        print(f"{slug:24} {len(buildings):5} buildings  {maxx - minx:6.0f} x {maxy - miny:5.0f} m")

    (OUT / "index.json").write_text(json.dumps({
        "sources": {
            "buildings": "Google Open Buildings v3, CC BY 4.0",
            "outlines": "© OpenStreetMap contributors, ODbL",
            "heights": f"Not measured; drawn at {DEFAULT_HEIGHT_M:g} m",
        },
        "islands": index,
    }, ensure_ascii=False, separators=(",", ":")))


if __name__ == "__main__":
    main()
