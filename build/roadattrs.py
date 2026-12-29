"""Road attributes from the public sources, conflated onto the county E911 centrelines (vec tiles).

For each county road line, points every ~25 m look for attribute lines within 8 m whose direction is within 20
degrees; the feature with the most votes (at least half the samples) wins per source. Precedence for the posted
speed: VDOT posted speed limits > Town of Front Royal roads > county E911 speed > OSM maxspeed. One-way comes
from OSM (direction relative to the county line), lanes/divided from VDOT (else OSM lanes), surface from VDOT
pavement (else OSM surface), condition from VDOT 2026 pavement condition.

Output per road (compact keys, only what is known):
  mph  posted limit, ms  its source (V VDOT, T town, C county, O OSM)
  ow   1 one-way along the line's digitized direction, -1 against it
  ln   lanes (both directions), dv 1 if divided
  sf   surface: a asphalt, c concrete, s surface treatment (chip seal), u unpaved/gravel
  cd   condition: E excellent, G good, F fair, P poor, V very poor
"""
import gzip
import json
import math
import os

import common as C

SOURCES = C.env_path("COUNTY_SIM_SOURCES", os.path.join(C.DATA, "sources"))
CAR = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street",
       "service", "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link"}


def _load(ds):
    from objects import allowed      # same license gate as the object tiles
    if not allowed(ds):
        return []
    p = os.path.join(SOURCES, ds, "norm.geojson.gz")
    if not os.path.exists(p):
        return []
    with gzip.open(p, "rt") as fh:
        return json.load(fh)["features"]


def _lines(geom):
    if geom["type"] == "LineString":
        return [geom["coordinates"]]
    if geom["type"] == "MultiLineString":
        return geom["coordinates"]
    return []


def _mph(v):
    if not v:
        return None
    s = str(v).split(";")[0].strip().lower()
    try:
        if s.endswith("mph"):
            return int(float(s[:-3]))
        n = float(s)
        return int(round(n / 1.609344 / 5) * 5) if n > 80 else int(n)    # km/h without unit
    except ValueError:
        return None


SURF_VDOT = {"Bituminous": "a", "Non Plant Mix/Surface Treatment": "s", "Unpaved": "u",
             "Continuously Reinforced Concrete Pavement (CRCP)": "c", "Jointed Reinforced Concrete Pavement (JRCP)": "c",
             "Bituminous over Continuous Concrete (BOC)": "a"}
SURF_OSM = {"asphalt": "a", "paved": "a", "concrete": "c", "concrete:plates": "c", "chipseal": "s", "unpaved": "u",
            "gravel": "u", "ground": "u", "dirt": "u", "compacted": "u", "fine_gravel": "u", "earth": "u", "grass": "u"}
COND = {"Excellent": "E", "Good": "G", "Fair": "F", "Poor": "P", "Very Poor": "V"}


class Conflator:
    def __init__(self):
        from shapely import STRtree
        from shapely.geometry import LineString
        self.segs = []      # (layer, feature index, props, (ax, ay, bx, by))
        geoms = []

        def add(layer, idx, props, coords):
            m = [C.enu(lat, lng) for lng, lat, *_ in coords]
            for i in range(len(m) - 1):
                a, b = m[i], m[i + 1]
                if a == b:
                    continue
                self.segs.append((layer, idx, props, (a[0], a[1], b[0], b[1])))
                geoms.append(LineString([a, b]))

        for i, f in enumerate(_load("vdot-speed-limits")):
            if f["properties"].get("mph"):
                for ln in _lines(f["geometry"]):
                    add("vsp", i, {"mph": f["properties"]["mph"]}, ln)
        for i, f in enumerate(_load("tofr-roads")):
            p = f["properties"]
            if p.get("layer") == "town_road" and p.get("mph"):
                for ln in _lines(f["geometry"]):
                    add("twn", i, {"mph": p["mph"]}, ln)
        for i, f in enumerate(_load("osm-roads")):
            p = f["properties"]
            if p.get("highway") not in CAR:
                continue
            props = {}
            if _mph(p.get("maxspeed")):
                props["mph"] = _mph(p.get("maxspeed"))
            if p.get("oneway") in ("yes", "-1") or p.get("junction") == "roundabout":
                props["ow"] = -1 if p.get("oneway") == "-1" else 1
            try:
                if p.get("lanes"):
                    props["ln"] = int(str(p["lanes"]).split(";")[0])
            except ValueError:
                pass
            if p.get("surface") in SURF_OSM:
                props["sf"] = SURF_OSM[p["surface"]]
            if props:
                for ln in _lines(f["geometry"]):
                    add("osm", i, props, ln)
        for i, f in enumerate(_load("vdot-lanes")):
            p = f["properties"]
            if p.get("lanes"):
                for ln in _lines(f["geometry"]):
                    add("vln", i, {"ln": int(p["lanes"]), "dv": 1 if p.get("divided") == "D" else 0}, ln)
        for i, f in enumerate(_load("vdot-pavement")):
            p = f["properties"]
            if p.get("layer") == "surface_type" and p.get("surface") in SURF_VDOT:
                for ln in _lines(f["geometry"]):
                    add("vsf", i, {"sf": SURF_VDOT[p["surface"]]}, ln)
            elif p.get("layer") == "condition_2026" and p.get("condition") in COND:
                for ln in _lines(f["geometry"]):
                    add("vcd", i, {"cd": COND[p["condition"]]}, ln)
        self.tree = STRtree(geoms)
        self.geoms = geoms

    def match(self, m):
        """m: county road polyline in local metres. Returns {layer: (props, along_sign)} for the winning features."""
        from shapely.geometry import Point
        L = sum(math.dist(m[i], m[i + 1]) for i in range(len(m) - 1))
        if L <= 0:
            return {}
        ns = max(3, min(40, int(L / 25)))
        samples = []
        for k in range(ns):
            s = L * (k + 0.5) / ns
            acc = 0.0
            for i in range(len(m) - 1):
                d = math.dist(m[i], m[i + 1])
                if acc + d >= s and d > 0:
                    u = (s - acc) / d
                    samples.append((m[i][0] + (m[i + 1][0] - m[i][0]) * u, m[i][1] + (m[i + 1][1] - m[i][1]) * u,
                                    (m[i + 1][0] - m[i][0]) / d, (m[i + 1][1] - m[i][1]) / d))
                    break
                acc += d
        votes = {}
        pts = [Point(x, y) for x, y, _, _ in samples]
        idx_pairs = self.tree.query(pts, predicate="dwithin", distance=8.0)
        per_sample = {}
        for si, gi in zip(*idx_pairs):
            per_sample.setdefault(int(si), []).append(int(gi))
        for si, gis in per_sample.items():
            x, y, tx, ty = samples[si]
            seen = set()
            for gi in gis:
                layer, fidx, props, (ax, ay, bx, by) = self.segs[gi]
                dx, dy = bx - ax, by - ay
                dl = math.hypot(dx, dy)
                cos = (dx * tx + dy * ty) / dl
                if abs(cos) < math.cos(math.radians(20)):
                    continue
                k = (layer, fidx)
                if k in seen:
                    continue
                seen.add(k)
                v = votes.setdefault(k, [0, 0.0, props])
                v[0] += 1
                v[1] += 1 if cos > 0 else -1
        best = {}
        for (layer, _fidx), (n, along, props) in votes.items():
            if n < max(1, ns * 0.5):
                continue
            if layer not in best or n > best[layer][0]:
                best[layer] = (n, along, props)
        return {k: (v[2], 1 if v[1] >= 0 else -1) for k, v in best.items()}


def attributes(match, county_speed):
    """Merge per-source matches into the compact attribute dict (see module doc)."""
    a = {}
    for layer, code in (("vsp", "V"), ("twn", "T")):
        if layer in match and match[layer][0].get("mph"):
            a["mph"], a["ms"] = match[layer][0]["mph"], code
            break
    else:
        if county_speed:
            a["mph"], a["ms"] = int(county_speed), "C"
        elif "osm" in match and match["osm"][0].get("mph"):
            a["mph"], a["ms"] = match["osm"][0]["mph"], "O"
    if "osm" in match and match["osm"][0].get("ow"):
        a["ow"] = match["osm"][0]["ow"] * match["osm"][1]
    if "vln" in match and match["vln"][0].get("ln"):
        a["ln"] = match["vln"][0]["ln"]
        if match["vln"][0].get("dv"):
            a["dv"] = 1
    elif "osm" in match and match["osm"][0].get("ln"):
        a["ln"] = match["osm"][0]["ln"]
    if "vsf" in match:
        a["sf"] = match["vsf"][0]["sf"]
    elif "osm" in match and match["osm"][0].get("sf"):
        a["sf"] = match["osm"][0]["sf"]
    if "vcd" in match:
        a["cd"] = match["vcd"][0]["cd"]
    return a
