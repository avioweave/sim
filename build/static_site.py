"""Static demo tile set (GitHub Pages): only license-clean inputs, built into a scratch data dir.

    COUNTY_SIM_STATIC=<scratch dir> .venv/bin/python build/static_site.py [step ...]

Steps (default: all, in this order): src, data, approach, vec, bld, privacy, routes, airport, railnet, terrain, brg,
cuts, manifest, report. `railnet` = build/railnet.py from the avioweave-terrain track graph (see step_railnet). `airport` = build/airport.py (runway, taxiways, apron from OSM aeroway + FAA NASR runway size).
`approach` = build/approach_clear.py on the linked flora: trees above FRR's runway approach surfaces are topped or cut
(AC 150/5300-13B Table 3-2), so the live flora can lag behind without the static demo burying the runway on final.

The live build reads two inputs with silent reuse terms: Warren County GIS E911 road centrelines (vec roads, car
tour, bridge and grade-separation spans, terrain cuts) and VGIN building footprints (bld). This script builds the
same layers with the SAME builders from open substitutes, by pointing COUNTY_SIM_SRC at a shim input dir:

  county/raw/county-roads    <- OpenStreetMap highway=* car roads (ODbL), in the county schema (street, routenum,
                                class, speed); speed is a per-class GUESS used only for ribbon width
  county/raw/railroad        <- OpenStreetMap railway=rail (ODbL)
  county/raw/buildings       <- Overture buildings (OpenStreetMap + Microsoft ML Buildings, ODbL)
  county/raw/boat-landings, trailheads <- empty (Warren County GIS, terms silent)
  county/raw/{county-boundary, nbi-bridges, nhd-*, osm, snp-boundary} <- linked unchanged (public domain / ODbL)
  terrain/, buildings3d/     <- linked unchanged (USGS 3DEP, public domain)

Every other raw input (addresses, parcels, zoning, conservation lands, town boundary, ...) is simply absent, so a
builder that tried to read one would fail instead of shipping it. flora / furn / wire / tall are hardlinked from the
live version (their sources are already gated: build/objects.py HELD_SOURCES; flora = NLCD/FIA/CDL/NHD/OSM/
Overture/FAA). Terrain is the live terrain with the tiles cut under county-road overpasses rebuilt from the DEM, then
cut again along the OpenStreetMap-based grade separations. No live file is written: the scratch dir is separate.
"""
import gzip
import json
import os
import re
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import common as C  # noqa: E402  (reads the repo .env: live COUNTY_SIM_SRC / COUNTY_SIM_DATA as defaults)

LIVE_SRC = C.SRC
LIVE_DATA = C.DATA
LIVE_SOURCES = C.env_path("COUNTY_SIM_SOURCES", os.path.join(LIVE_DATA, "sources"))
OUT = os.path.expanduser(os.environ.get("COUNTY_SIM_STATIC", "data-static"))
SRC = os.path.join(OUT, "src")
DATA = os.path.join(OUT, "data")
PY = os.environ.get("COUNTY_SIM_PY", sys.executable)
V = C.TILES_VERSION


def live_version():
    """Live tile version to hardlink from: COUNTY_SIM_LIVE_TILES, else this branch's version if the live data dir has
    it, else the newest live version (a version bump lands here before the live data dir is rebuilt)."""
    v = os.environ.get("COUNTY_SIM_LIVE_TILES")
    if v:
        return v
    root = os.path.join(LIVE_DATA, "tiles")
    if os.path.isdir(os.path.join(root, V)):
        return V
    have = [d for d in os.listdir(root) if re.fullmatch(r"v\d+", d)]
    return max(have, key=lambda d: int(d[1:]))

CLEAN_RAW = ["county-boundary", "nbi-bridges", "nhd-areas", "nhd-flowlines", "nhd-waterbodies", "osm", "snp-boundary"]
EMPTY_RAW = ["boat-landings", "trailheads"]
LINKED_LAYERS = ["flora", "furn", "wire", "tall"]

# OpenStreetMap highway -> the county E911 class codes the builders and client expect, and a width-only speed guess
OSM_CLASS = {"motorway": (50, 65), "trunk": (40, 55), "primary": (40, 45), "secondary": (30, 45),
             "tertiary": (20, 35), "unclassified": (10, 35), "residential": (10, 25), "living_street": (0, 15),
             "motorway_link": (55, 35), "trunk_link": (55, 35), "primary_link": (55, 35),
             "secondary_link": (55, 30), "tertiary_link": (55, 30), "service": (98, 15)}


def osm_class(props):
    """(class, speed) for an OSM way, or None when it is not drawn (tracks, paths, driveways, parking aisles)."""
    hw = props.get("highway")
    if hw not in OSM_CLASS:
        return None
    if hw == "service" and not props.get("name") and props.get("service") != "alley":
        return None
    if props.get("access") in ("private", "no") and hw == "service":
        return None
    return OSM_CLASS[hw]


def osm_routenum(ref):
    """'US 340;US 522' -> '340'; 'SR 769' -> '769'; None when there is no number."""
    if not ref:
        return None
    m = re.search(r"(\d+[A-Z]?)", str(ref).split(";")[0])
    return m.group(1) if m else None


def osm_roads_fc(features):
    out = []
    for f in features:
        p = f["properties"]
        c = osm_class(p)
        if c is None or f["geometry"]["type"] not in ("LineString", "MultiLineString"):
            continue
        out.append({"type": "Feature", "geometry": f["geometry"],
                    "properties": {"street": p.get("name") or "", "routenum": osm_routenum(p.get("ref")),
                                   "class": c[0], "oneway": p.get("oneway"), "speed": c[1], "osm": p.get("osm")}})
    return {"type": "FeatureCollection", "features": out}


def write_gz(path, doc):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with gzip.open(path + ".tmp", "wt") as fh:
        json.dump(doc, fh, separators=(",", ":"))
    os.replace(path + ".tmp", path)


def link(src, dst):
    if os.path.lexists(dst):
        os.remove(dst)
    os.symlink(src, dst)


def step_src():
    raw = os.path.join(SRC, "county", "raw")
    os.makedirs(raw, exist_ok=True)
    for name in CLEAN_RAW:
        link(os.path.join(LIVE_SRC, "county", "raw", name + ".geojson.gz"), os.path.join(raw, name + ".geojson.gz"))
    for sub in ("terrain", "buildings3d"):
        link(os.path.join(LIVE_SRC, sub), os.path.join(SRC, sub))
    for name in EMPTY_RAW:
        write_gz(os.path.join(raw, name + ".geojson.gz"), {"type": "FeatureCollection", "features": []})
    with gzip.open(os.path.join(LIVE_SOURCES, "osm-roads", "norm.geojson.gz"), "rt") as fh:
        roads = osm_roads_fc(json.load(fh)["features"])
    write_gz(os.path.join(raw, "county-roads.geojson.gz"), roads)
    with gzip.open(os.path.join(LIVE_SRC, "county", "raw", "osm.geojson.gz"), "rt") as fh:
        osm = json.load(fh)["features"]
    rail = [{"type": "Feature", "geometry": f["geometry"], "properties": {}} for f in osm
            if f["properties"].get("railway") == "rail" and f["geometry"]["type"] in ("LineString", "MultiLineString")]
    write_gz(os.path.join(raw, "railroad.geojson.gz"), {"type": "FeatureCollection", "features": rail})
    with gzip.open(os.path.join(LIVE_SOURCES, "overture", "norm.geojson.gz"), "rt") as fh:
        ov = json.load(fh)["features"]
    bld = [{"type": "Feature", "geometry": f["geometry"], "properties": {"src": f["properties"].get("src")}} for f in ov
           if f["properties"].get("layer") == "building" and not f["properties"].get("is_underground")]
    write_gz(os.path.join(raw, "buildings.geojson.gz"), {"type": "FeatureCollection", "features": bld})
    print("src", {"osm_roads": len(roads["features"]), "osm_rail": len(rail), "overture_buildings": len(bld)})


def step_data():
    tiles = os.path.join(DATA, "tiles", V)
    os.makedirs(tiles, exist_ok=True)
    os.makedirs(os.path.join(DATA, "routes"), exist_ok=True)
    link(os.path.join(LIVE_DATA, "raw"), os.path.join(DATA, "raw"))      # OSM aeroway/place extract (ODbL)
    for layer in LINKED_LAYERS + ["terrain"]:
        dst = os.path.join(tiles, layer)
        if os.path.exists(dst):
            shutil.rmtree(dst)
        subprocess.run(["cp", "-al", os.path.join(LIVE_DATA, "tiles", live_version(), layer), dst], check=True)
    for layer in ("vec", "bld", "brg"):
        d = os.path.join(tiles, layer)
        if os.path.exists(d):
            shutil.rmtree(d)
    print("data", tiles, "(layers linked from live", live_version() + ")")


def env():
    e = dict(os.environ, COUNTY_SIM_SRC=SRC, COUNTY_SIM_DATA=DATA, COUNTY_SIM_SOURCES=LIVE_SOURCES)
    e.pop("COUNTY_SIM_ALLOW_HELD", None)
    return e


def run(*args):
    subprocess.run([PY, *args], cwd=os.path.dirname(HERE), env=env(), check=True)


def step_uncut():
    """Rebuild, from the DEM, every live terrain tile the live (county-road) grade cuts lowered."""
    code = r"""
import json, os, sys
sys.path.insert(0, 'build')
import common as C, terrain as T, terrain_cuts as TC
import numpy as np
cuts = json.load(open(sys.argv[1]))['cuts']
S, Sc = C.Surface(use_1m=True), C.Surface(use_1m=False)
n = 0
for z in TC.ZOOMS:
    keys = set()
    for cut in cuts:
        c = np.asarray(cut['c'], dtype=float).reshape(-1, 2)
        pad = cut['hw'] + 40 + float(cut.get('depth', 5.0))
        (e0, n0), (e1, n1) = c.min(axis=0) - pad, c.max(axis=0) + pad
        la0, lo0 = C.from_enu(e0, n0); la1, lo1 = C.from_enu(e1, n1)
        keys |= set(C.tiles_in_bbox(z, lo0, la0, lo1, la1))
    for x, y in keys:
        p = os.path.join(C.TILES, 'terrain', str(z), str(x), f'{y}.bin')
        if not os.path.exists(p):
            continue
        LAT, LNG = T.grid_latlng(z, x, y)
        h = (S if z >= 15 else Sc).sample(LAT.ravel(), LNG.ravel()).reshape(LAT.shape)
        C.write_bytes(p, T.encode(h))    # os.replace: the hardlinked live file is never written
        n += 1
print('uncut terrain tiles rebuilt', n)
"""
    run("-c", code, os.path.join(LIVE_DATA, "grade-cuts.json"))


PRIVATE_KINDS = ("place:isolated_dwelling", "place:farm")    # OSM names of single homesteads / farms: never label a residence


def step_privacy():
    """Drop vec labels that can name a home (OSM place=isolated_dwelling / farm). Other labels are towns, villages,
    neighbourhoods, peaks, viewpoints, public places and NBI bridges."""
    root = os.path.join(DATA, "tiles", V, "vec")
    dropped = []
    for dp, _dn, fn in os.walk(root):
        for f in fn:
            p = os.path.join(dp, f)
            d = json.load(open(p))
            keep = [q for q in d.get("pts", []) if q[0] not in PRIVATE_KINDS]
            if len(keep) != len(d.get("pts", [])):
                dropped += [q[1] for q in d["pts"] if q[0] in PRIVATE_KINDS]
                d["pts"] = keep
                if any(d.get(k) for k in ("roads", "rail", "water", "rivers", "pts", "cl")):
                    C.write_json(p, d)
                else:
                    os.remove(p)
    print("privacy: dropped", len(dropped), "home/farm labels")


STATIC_DROP_CREDITS = ("Aerial imagery", "Building footprints", "Roads (names, speeds)", "Planned and under-construction",
                       "Building heights outside the lidar tile")
STATIC_CREDITS_EXTRA = [
    {"layer": "Roads (geometry, names, route numbers, one-way, lanes, surface, maxspeed), railroad, car tour path",
     "source": "OpenStreetMap highway=* car roads and railway=rail (Overpass extract, 2026-12-25); road width falls back to a per-class guess where OSM has no lanes",
     "license": "Open Database License (ODbL) 1.0", "credit": "\u00a9 OpenStreetMap contributors",
     "link": "https://www.openstreetmap.org/copyright"},
    {"layer": "Building footprints and heights outside the lidar tile",
     "source": "Overture Maps Foundation buildings theme (OpenStreetMap buildings and Microsoft ML Buildings footprints and heights); heights elsewhere estimated from footprint size",
     "license": "Open Database License (ODbL) 1.0", "credit": "\u00a9 OpenStreetMap contributors, Overture Maps Foundation, Microsoft",
     "link": "https://docs.overturemaps.org/attribution/"},
    {"layer": "Place-name positions", "source": "USGS Geographic Names Information System (GNIS)",
     "license": "Public domain (U.S. Government work)", "credit": "U.S. Geological Survey"},
    {"layer": "Ground colours (this demo)", "source": "Height and slope shading (USGS 3DEP) where no AvioWeave maps material cells exist; no aerial imagery in this demo",
     "license": "Public domain", "credit": "U.S. Geological Survey, 3DEP"},
]
STATIC_CONSIDERED_EXTRA = [
    {"name": "VBMP aerial imagery (VGIN)", "why": "used in the owner's local build; left out of this static demo to keep it small (an open NAIP layer is planned)",
     "link": "https://vgin.vdem.virginia.gov/"},
    {"name": "Virginia Building Footprints (VGIN)", "why": "terms unclear; the demo uses Overture footprints instead",
     "link": "https://vgin.vdem.virginia.gov/"},
    {"name": "Warren County GIS E911 road centrelines, boat landings, trailheads", "why": "terms unclear; the demo uses OpenStreetMap roads",
     "link": "https://warrengis-warrencountyva.hub.arcgis.com/"},
    {"name": "US DOT National Address Database", "why": "public domain, but no address search in this demo (no addresses are shipped)",
     "link": "https://www.transportation.gov/gis/national-address-database"},
]


def static_text(s):
    return (s.replace("county road centrelines", "OpenStreetMap roads").replace("county road centreline", "OpenStreetMap road")
            .replace("Spans where county roads", "Spans where OpenStreetMap roads"))


# Public AvioWeave maps collection (github.com/avioweave/maps, served by GitHub Pages).
PUBLIC_MAPS_BASE = "https://avioweave.github.io/maps/"


def step_static_manifest():
    """Rewrite manifest.json / credits.json in the scratch data dir for the static site."""
    mp = os.path.join(DATA, "manifest.json")
    man = json.load(open(mp))
    man.pop("tex", None)
    for k in ("tex", "aerial"):
        man["layers"].pop(k, None)
    man["static"] = True
    # material ground (web/js/material.js): root of an avioweave-maps collection (index.json + cells/z11/x/y/...),
    # relative to the site root or an absolute URL. The client computes cell URLs from coordinates and falls back to
    # height/slope shading where none exist. Default: the public collection's GitHub Pages site (same origin as the
    # public demo, so no CORS and no copy of the cells in the sim site). COUNTY_SIM_MAPS_BASE overrides it
    # (e.g. "maps/" for a copy inside the site); "0" or "off" leaves it out.
    maps_base = os.environ.get("COUNTY_SIM_MAPS_BASE", PUBLIC_MAPS_BASE)
    if maps_base and maps_base not in ("0", "off"):
        man["maps"] = {"base": maps_base, "format": "avioweave-map-package@1"}
    else:
        man.pop("maps", None)
    man["disabled"] = {"aerial": "no aerial imagery in the static demo (ground drawn from AvioWeave maps material classes)",
                       "planned_roads": "paper-street checks use county E911 centrelines (terms unclear)",
                       "gps": "no address search (no addresses shipped)",
                       "stats": "no server (aerial cache stats)"}
    for r in man.get("routes", {}).values():
        if r.get("title"):
            r["title"] = static_text(r["title"])
    for p in man.get("places", []):
        p["from"] = static_text(p.get("from", ""))
    C.write_json(mp, man)
    for f in os.listdir(os.path.join(DATA, "routes")):
        if f.endswith(".json"):
            rp = os.path.join(DATA, "routes", f)
            d = json.load(open(rp))
            if isinstance(d, dict) and d.get("title"):
                d["title"] = static_text(d["title"])
                C.write_json(rp, d)
    sys.path.insert(0, HERE)
    import manifest as M
    credits = [dict(c, source=static_text(c["source"]), layer=c["layer"]) for c in M.CREDITS
               if not c["layer"].startswith(STATIC_DROP_CREDITS)]
    credits = STATIC_CREDITS_EXTRA + credits
    considered = [c for c in M.CONSIDERED if not c["name"].startswith("VGIN address")] + STATIC_CONSIDERED_EXTRA
    C.write_json(os.path.join(DATA, "credits.json"), {"credits": credits, "considered": considered})
    print("static manifest + credits:", len(credits), "credits,", len(considered), "considered")


def step_report():
    tiles = os.path.join(DATA, "tiles", V)
    rows, total, files = {}, 0, 0
    for layer in sorted(os.listdir(tiles)):
        n = b = 0
        for dp, _dn, fn in os.walk(os.path.join(tiles, layer)):
            for f in fn:
                n += 1
                b += os.path.getsize(os.path.join(dp, f))
        rows[layer] = {"tiles": n, "MB": round(b / 1e6, 2)}
        total += b
        files += n
    extra = 0
    for dp, _dn, fn in os.walk(os.path.join(DATA, "routes")):
        extra += sum(os.path.getsize(os.path.join(dp, f)) for f in fn)
    for f in ("manifest.json", "credits.json"):
        extra += os.path.getsize(os.path.join(DATA, f))
    rep = {"layers": rows, "tiles_total_MB": round(total / 1e6, 2), "tile_files": files,
           "manifest_routes_credits_MB": round(extra / 1e6, 2)}
    C.write_json(os.path.join(OUT, "static-report.json"), rep)
    print(json.dumps(rep, indent=1))


def step_railnet():
    """Rail network (build/railnet.py) from the avioweave-terrain track graph: OSM + FRA NARN tracks checked against
    NAIP (open sources only). The graph file: COUNTY_SIM_RAIL_GRAPH, else <static dir>/sources-extra/avioweave-rail/
    graph.json (written by `python -m avt.rail.run write` in avioweave-terrain). Skipped with a note when absent: the
    client then falls back to the single rail route."""
    g = os.path.expanduser(os.environ.get("COUNTY_SIM_RAIL_GRAPH", os.path.join(OUT, "sources-extra", "avioweave-rail", "graph.json")))
    if not os.path.exists(g):
        print("railnet: no track graph at", g, "- skipped (the train keeps the single stitched route)")
        return
    os.environ["COUNTY_SIM_RAIL_GRAPH"] = g
    run("build/railnet.py")


STEPS = {
    "src": step_src,
    "data": step_data,
    "approach": lambda: run("build/approach_clear.py", os.path.join(DATA, "tiles", V, "flora"),
                            "--json", os.path.join(OUT, "approach-clear.json")),
    "vec": lambda: run("build/layers.py", "vec"),
    "bld": lambda: run("build/layers.py", "bld"),
    "privacy": step_privacy,
    "routes": lambda: run("build/layers.py", "routes"),
    "airport": lambda: run("build/airport.py"),
    "railnet": step_railnet,
    "terrain": step_uncut,
    "brg": lambda: run("build/bridges.py"),
    "cuts": lambda: run("build/terrain_cuts.py"),
    "manifest": lambda: (run("build/manifest.py"), step_static_manifest()),
    "report": step_report,
}

if __name__ == "__main__":
    want = sys.argv[1:] or list(STEPS)
    if os.path.realpath(OUT).startswith(os.path.realpath(LIVE_DATA) + os.sep) or os.path.realpath(OUT) == os.path.realpath(LIVE_DATA):
        sys.exit("refusing: the static scratch dir must not be inside the live data dir")
    for s in want:
        print("==", s, flush=True)
        STEPS[s]()
