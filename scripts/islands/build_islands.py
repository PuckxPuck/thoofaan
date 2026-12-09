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
BBOX = (-0.8, 72.5, 7.2, 73.9)  # south, west, north, east: the whole country
# S2 level-4 cells covering the country. 3b1 is mostly India (1.6 GB) and only clips the north-east
# corner, so every tile is streamed and only rows inside BBOX are cached.
GOOGLE_TILES = ["24b", "3b1", "3b3", "3b5", "3b7"]
MIN_CONFIDENCE = 0.7
SIMPLIFY_M = 0.6
DEFAULT_HEIGHT_M = 4.0
USER_AGENT = "thoofaan-island-pipeline"
OVERPASS = "https://overpass-api.de/api/interpreter"

# Inhabited islands, keyed by OSM English name. A (name, lat) pair disambiguates islands that share a
# name; the lat is the outline's centroid. Industrial, airport and resort islands are left out.
ISLANDS = {
    "L": [("Gan", 1.912), "Fonadhoo", "Isdhoo", "Maavah", "Dhanbidhoo", ("Maamendhoo", 1.817), "Maabaidhoo", "Kunahandhoo", ("Hithadhoo", 1.797), ("Mandoo", 2.012)],
    "TH": [("Guraidhoo", 2.325), "Veymandoo", "Vilufushi", "Thimarafushi", "Madifushi", "Hirilandhoo", "Kinbidhoo", "Dhiyamigili",
           ("Kandoodhoo", 2.321), ("Omadhoo", 2.168), "Gaadhiffushi", "Burunee", "Vandhoo"],
    "DH": ["Kudahuvadhoo", "Hulhudheli", "Maaenboodhoo", ("Meedhoo", 2.998), "Rinbudhoo", "Bandidhoo"],
    "F": [("Nilandhoo", 3.057), "Bileddhoo", ("Magoodhoo", 3.077), "Feeali", "Dharanboodhoo"],
    "M": ["Mulah", "Muli", "Kolhufushi", "Dhiggaru", "Naalaafushi", ("Maduvvaree", 3.105), ("Veyvah", 2.956), "Raimmandhoo"],
    "V": ["Felidhoo", ("Keyodhoo", 3.462), ("Thinadhoo", 3.488), "Rakeedhoo", "Fulidhoo"],
    "HA": [("Thuraakunu", 7.1043), ("Uligan", 7.082), ("Mulhadhoo", 7.0124), ("Hoarafushi", 6.9789), ("Kelaa", 6.9547), ("Ihavandhoo", 6.9546),
           ("Vashafaru", 6.8975), ("Filladhoo", 6.8894), ("Dhidhdhoo", 6.8869), ("Maarandhoo", 6.8527), ("Thakandhoo", 6.8441), ("Muraidhoo", 6.8379),
           ("Utheemu", 6.8349), ("Baarah", 6.8164)],
    "HDH": [("Hanimaadhoo", 6.7561), ("Naavaidhoo", 6.7469), ("Finey", 6.7459), ("Hirimaradhoo", 6.7248), ("Nellaidhoo", 6.715), ("Nolhivaranfaru", 6.6974),
            ("Naagoashi", 6.6701), ("Kurinbi", 6.6657), ("Nolhivaram", 6.6624), ("Kulhudhuffushi", 6.6232), ("Kumundhoo", 6.5721), ("Vaikaradhoo", 6.5497),
            ("Neykurendhoo", 6.5431), ("Makunudhoo", 6.4096)],
    "SH": [("Kanditheemu", 6.4403), ("Noomaraa", 6.4341), ("Goidhoo", 6.4301), ("Feydhoo", 6.3605), ("Feevah", 6.3492), ("Bileffahi", 6.3379),
           ("Foakaidhoo", 6.3266), ("Milandhoo", 6.2863), ("Narudhoo", 6.2643), ("Maroshi", 6.2096), ("Lhaimagu", 6.1641), ("Funadhoo", 6.1524),
           ("Komandoo", 6.054), ("Maaungoodhoo", 6.0368)],
    "N": [("Henbadhoo", 5.9676), ("Kendhikulhudhoo", 5.9526), ("Maalhendhoo", 5.9012), ("Kudafari", 5.8829), ("Landhoo", 5.8816), ("Maafaru", 5.8252),
          ("Lhohi", 5.8162), ("Miladhoo", 5.7904), ("Magoodhoo", 5.7764), ("Manadhoo", 5.7657), ("Holhudhoo", 5.7549), ("Foddhoo", 5.7437), ("Velidhoo", 5.6645)],
    "R": [("Alifushi", 5.9673), ("Vaadhoo", 5.8566), ("Rasgetheemu", 5.8077), ("Angolhitheemu", 5.7927), ("Hulhudhuffaaru", 5.765), ("Ungoofaaru", 5.6692),
          ("Dhuvaafaru", 5.6287), ("Maakurathu", 5.6061), ("Rasmaadhoo", 5.563), ("Innamaadhoo", 5.5496), ("Maduvvaree", 5.4862), ("Inguraidhoo", 5.477),
          ("Fainu", 5.4634), ("Meedhoo", 5.4581), ("Kinolhas", 5.4484)],
    "B": [("Kudarikilu", 5.3003), ("Kamadhoo", 5.2819), ("Kendhoo", 5.2753), ("Kihaadhoo", 5.2151), ("Dhonfanu", 5.1878), ("Dharavandhoo", 5.1573),
          ("Maalhos", 5.1346), ("Eydhafushi", 5.1026), ("Thulhaadhoo", 5.0216), ("Hithaadhoo", 5.0072), ("Fulhadhoo", 4.8849), ("Fehendhoo", 4.8816),
          ("Goidhoo", 4.873)],
    "LH": [("Hinnavaru", 5.4926), ("Naifaru", 5.4454), ("Maafilaafushi", 5.3626), ("Kurendhoo", 5.3338), ("Olhuvelifushi", 5.2785)],
    "K": [("Kaashidhoo", 4.9558), ("Gaafaru", 4.7362), ("Dhiffushi", 4.4417), ("Thulusdhoo", 4.373), ("Huraa", 4.3335), ("Himmafushi", 4.3081),
          ("Gulhi", 3.9898), ("Maafushi Island", 3.9409), ("Guraidhoo", 3.9014)],
    "AA": [("Thoddoo", 4.4372), ("Rasdhoo", 4.263), ("Ukulhas", 4.2151), ("Mathiveri", 4.1919), ("Bodufolhudhoo", 4.1856), ("Feridhoo", 4.051),
           ("Maalhos", 3.9863), ("Himandhoo", 3.9206)],
    "ADH": [("Hangnaameedhoo", 3.8493), ("Omadhoo", 3.7916), ("Kunburudhoo", 3.7756), ("Mahibadhoo", 3.7573), ("Mandhoo", 3.698), ("Dhangethi", 3.6074),
            ("Dhigurah", 3.5301), ("Fenfushi", 3.4893), ("Didhdhoo", 3.4842), ("Maamigili", 3.4742)],
    "GA": [("Kolamaafushi", 0.8379), ("Villingili", 0.7566), ("Maamendhoo", 0.7141), ("Nilandhoo", 0.6363), ("Dhaandhoo", 0.621), ("Dhevvadhoo", 0.5571),
           ("Kondey", 0.4986), ("Gemanafushi", 0.4426), ("Kanduhulhudhoo", 0.3512)],
    "GDH": [("Thinadhoo", 0.5325), ("Madaveli", 0.4586), ("Hoandedhdhoo", 0.4444), ("Nadellaa", 0.2935), ("Gadhdhoo", 0.2901), ("Rathafandhoo", 0.2527),
            ("Vaadhoo", 0.2274), ("Fiyoaree", 0.2216), ("Fares Maathodaa", 0.1997)],
    "GN": [("Fuvahmulah", -0.2957)],
    "S": [("Hulhumeedhoo", -0.5893), ("Hithadhoo", -0.6102), ("Gan", -0.6941)],
}
# Islands with no named place outline in OSM: found by a point on land, from place outlines or the coastline.
# name: (lat, lon, Dhivehi name)
ISLANDS_BY_POINT = {
    "K": {"Malé": (4.1755, 73.5093, "މާލެ"), "Hulhumalé": (4.2140, 73.5400, "ހުޅުމާލެ"), "Villimalé": (4.1732, 73.4852, "ވިލިމާލެ")},
}
DISPLAY_NAMES = {
    "Mandoo": "Mundoo", "Burunee": "Buruni", "Maduvvaree": "Maduvvari",
    "Uligan": "Uligamu", "Maafushi Island": "Maafushi", "Didhdhoo": "Dhihdhoo", "Fares Maathodaa": "Fares-Maathodaa",
}
# Dhivehi names for islands whose OSM outline has no name:dv, keyed by display name.
NAMES_DV = {
    "Thuraakunu": "ތުރާކުނު", "Uligamu": "އުލިގަމު", "Naavaidhoo": "ނައިވާދޫ", "Hirimaradhoo": "ހިރިމަރަދޫ", "Nellaidhoo": "ނެއްލައިދޫ",
    "Maafushi": "މާފުށި", "Mandhoo": "މަންދޫ", "Dhigurah": "ދިގުރަށް", "Maamigili": "މާމިގިލި", "Mundoo": "މުންޑޫ",
}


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
    if lat is None and len({round(g.centroid.y, 2) for _, g in matches}) > 1:
        sys.exit(f"{name} matches islands at lat {sorted(round(g.centroid.y, 4) for _, g in matches)}; give a (name, lat) pair")
    return max(matches, key=lambda m: m[1].area)


def fetch_buildings(tile: str) -> Path:
    """Stream one Open Buildings tile and cache only the rows inside BBOX."""
    path = CACHE / f"{tile}_bbox.csv.gz"
    if path.exists():
        return path
    s, w, n, e = BBOX
    url = f"https://storage.googleapis.com/open-buildings-data/v3/polygons_s2_level_4_gzip/{tile}_buildings.csv.gz"
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    with urllib.request.urlopen(req, timeout=300) as res, gzip.open(res, "rt") as src, gzip.open(tmp, "wt", newline="") as dst:
        reader = csv.reader(src)
        writer = csv.writer(dst)
        writer.writerow(next(reader))
        for row in reader:  # latitude, longitude, ...
            if s <= float(row[0]) <= n and w <= float(row[1]) <= e:
                writer.writerow(row)
    tmp.rename(path)
    return path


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
    csv.field_size_limit(10**9)
    for tile in GOOGLE_TILES:
        path = fetch_buildings(tile)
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
            "nameDv": c["tags"].get("name:dv") or NAMES_DV.get(c["name"], ""),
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
