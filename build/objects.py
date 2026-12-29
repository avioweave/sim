"""3D object PTiles from the public sources (see the data dir's sources/INTEGRATION-PLAN.md).

  furn z15  /t/<v>/furn/15/{x}/{y}.json   street furniture: poles, lamps, signs, signals, crosswalks, rail crossing
                                          hardware, speed-limit signs, substations
  wire z15  /t/<v>/wire/15/{x}/{y}.json   distribution wire spans (a span lives in the tile of its midpoint)
  tall z13  /t/<v>/tall/13/{x}/{y}.json   transmission towers + their spans, communication towers (aviation lights)
                                          water towers / storage tanks ('wt': k legs|multi|pedestal|ground, r radius, b tank bottom)

Object record: [type, e, n, ground_dm, heading_deg, height_dm, conf, src, extra]
  e, n       local metres (0.1 m), ground_dm = build-time ground height (the client re-drapes on its terrain)
  heading    compass bearing (degrees clockwise from north) that the object's FACE points toward
             (signs and signal heads face the drivers they control; poles: crossarm direction)
  conf       0 mapped (volunteer / agency point), 1 authoritative (agency inventory), 2 inferred (placed by a rule)
  src        index into the manifest's "obj_sources" list (dataset ids under sources/)
Span record: [e0, n0, h0, e1, n1, h1, conductors, sag_ratio, kind, conf, src, arm0_deg, arm1_deg, spread_m]
  h0/h1 = conductor attachment height above ground at each end, sag = span length x sag_ratio (parabola),
  arm*_deg = crossarm bearing at each end (conductors are offset along it), spread_m = half width of the bundle.
"""
import gzip
import json
import math
import os
import sys
import time
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C  # noqa: E402

FURN_Z = 15
WIRE_Z = 15
TALL_Z = 13
FURN_FAR_Z = 13       # far furniture: one marker per signal intersection / rail crossing, substations
TALL_FAR_Z = 11       # far tall: transmission lines as simple lines, masts, coarser night glow
FURN_FAR = "furn:%d" % FURN_FAR_Z
TALL_FAR = "tall:%d" % TALL_FAR_Z


def layer_z(z, default):
    """Out records carry either an int zoom (layer by convention) or an explicit 'layer:zoom' string."""
    if isinstance(z, str):
        layer, zz = z.split(":")
        return layer, int(zz)
    return ("tall" if z == TALL_Z else default), z
SOURCES = C.env_path("COUNTY_SIM_SOURCES", os.path.join(C.DATA, "sources"))

SRC_IDS = ["osm-power", "tofr-power", "osm-traffic-control", "vdot-traffic-signals", "fra-crossings",
           "vdot-speed-limits", "fcc-asr", "faa-obstacles", "osm-structures", "hifld-transmission",
           "osm-roads", "vdot-intersections", "viirs-vnl-2025"]
SRC = {k: i for i, k in enumerate(SRC_IDS)}

# License gate: only sources whose terms clearly permit reuse go into tiles. The Town of Front Royal ArcGIS layers
# carry no license or terms (blank licenseInfo), and the VDOT layers carry only a liability disclaimer, so both stay
# out until their terms are confirmed (COUNTY_SIM_ALLOW_HELD=1 builds them anyway, for local evaluation only).
HELD_SOURCES = {"tofr-power", "tofr-roads", "vdot-speed-limits", "vdot-lanes", "vdot-pavement",
                "vdot-traffic-signals", "vdot-intersections",
                "county-e911-speed"}     # Warren County GIS layers: terms silent (CATALOG-2 "Considered, with restrictions")


def allowed(ds):
    return ds not in HELD_SOURCES or os.environ.get("COUNTY_SIM_ALLOW_HELD") == "1"
MAPPED, AUTH, INFERRED = 0, 1, 2

RANK = {"motorway": 7, "trunk": 6, "primary": 5, "secondary": 4, "tertiary": 3, "unclassified": 2,
        "residential": 1, "living_street": 1, "service": 0}
for _k in ("motorway", "trunk", "primary", "secondary", "tertiary"):
    RANK[_k + "_link"] = RANK[_k] - 1


# ---------------------------------------------------------------- small pure helpers (unit tested)

def bearing(e0, n0, e1, n1):
    """Compass bearing in degrees (0 = north, 90 = east) from point 0 to point 1."""
    return (math.degrees(math.atan2(e1 - e0, n1 - n0)) + 360.0) % 360.0


def dir_of(b):
    """Unit vector (e, n) of compass bearing b degrees."""
    r = math.radians(b)
    return math.sin(r), math.cos(r)


def right_of(b):
    """Unit vector pointing to the right of a traveller heading along bearing b."""
    return dir_of(b + 90.0)


def ang_diff(a, b):
    d = abs((a - b + 180.0) % 360.0 - 180.0)
    return d


def axis_diff(a, b):
    """Difference between two undirected axes (0..90 degrees)."""
    d = ang_diff(a, b)
    return min(d, 180.0 - d)


def bisector(b_in, b_out):
    """Crossarm bearing at a support: perpendicular to the mean of the incoming and outgoing span bearings."""
    x = math.sin(math.radians(b_in)) + math.sin(math.radians(b_out))
    y = math.cos(math.radians(b_in)) + math.cos(math.radians(b_out))
    if abs(x) < 1e-9 and abs(y) < 1e-9:
        return (b_in + 90.0) % 360.0
    return (math.degrees(math.atan2(x, y)) + 90.0) % 360.0


def pole_height_from_length(length_ft):
    """Town pole length (ft) -> height above ground (m): embedment is 10 % of the length + 0.6 m (2 ft)."""
    L = float(length_ft) * 0.3048
    return L - (0.1 * L + 0.6)


TOWER_DEFAULT_H = {500000: 42.0, 345000: 36.0, 230000: 32.0, 138000: 25.0, 115000: 23.0, 69000: 18.0, 34500: 15.0}


def tower_default_height(volts):
    best = 15.0
    for v, h in sorted(TOWER_DEFAULT_H.items()):
        if volts >= v:
            best = h
    return best


def parse_volts(s):
    if not s:
        return 0
    try:
        return max(int(float(x)) for x in str(s).replace(",", ";").split(";") if x.strip())
    except ValueError:
        return 0


def cycle_phase(t, group, offset=0.0):
    """Guessed fixed-time plan (no public timing): 90 s cycle; group 0 (main street) green 50 s, yellow 4 s,
    all-red 2 s; group 1 (side street) green 28 s, yellow 4 s, all-red 2 s. Returns 'g', 'y' or 'r'.
    Mirrors web/js/objmath.js signalState()."""
    c = (t + offset) % 90.0
    if group == 0:
        return "g" if c < 50 else "y" if c < 54 else "r"
    c2 = c - 56.0
    return "g" if 0 <= c2 < 28 else "y" if 28 <= c2 < 32 else "r"


# ---------------------------------------------------------------- inputs

def load_norm(ds):
    with gzip.open(os.path.join(SOURCES, ds, "norm.geojson.gz"), "rt") as fh:
        return json.load(fh)["features"]


class Osm:
    """Raw Overpass extract: nodes (id -> lat, lon, tags) and car-road ways with node ids."""

    def __init__(self):
        with gzip.open(os.path.join(SOURCES, "osm-3d", "overpass-3d.json.gz"), "rt") as fh:
            els = json.load(fh)["elements"]
        self.nodes = {}
        self.node_tags = {}
        self.ways = []          # (id, tags, [node ids], [(e, n)])
        self.power_ways = []
        self.rail_ways = []
        for el in els:
            if el["type"] == "node":
                self.nodes[el["id"]] = C.enu(el["lat"], el["lon"])
                if el.get("tags"):
                    self.node_tags[el["id"]] = el["tags"]
        for el in els:
            if el["type"] != "way" or "geometry" not in el:
                continue
            t = el.get("tags", {})
            pts = [C.enu(g["lat"], g["lon"]) if g else None for g in el["geometry"]]
            if any(p is None for p in pts):
                continue
            for nid, p in zip(el["nodes"], pts):
                self.nodes.setdefault(nid, p)
            if t.get("highway") in RANK and t.get("service") not in ("parking_aisle", "driveway", "drive-through"):
                self.ways.append((el["id"], t, el["nodes"], pts))
            if t.get("power") in ("line", "minor_line"):
                self.power_ways.append((el["id"], t, el["nodes"], pts))
            if t.get("railway") == "rail":
                self.rail_ways.append((el["id"], t, el["nodes"], pts))
        self.node_ways = defaultdict(list)
        for wi, (_wid, _t, nids, _p) in enumerate(self.ways):
            for i, nid in enumerate(nids):
                self.node_ways[nid].append((wi, i))
        self.junction = {nid for nid, lst in self.node_ways.items() if len({w for w, _ in lst}) >= 2}
        self.grid = defaultdict(list)       # 30 m grid of road segments for nearest-road queries
        for wi, (_wid, _t, _nids, pts) in enumerate(self.ways):
            for i in range(len(pts) - 1):
                (ax, ay), (bx, by) = pts[i], pts[i + 1]
                steps = max(1, int(math.hypot(bx - ax, by - ay) / 20))
                seen = set()
                for s in range(steps + 1):
                    k = (int((ax + (bx - ax) * s / steps) // 30), int((ay + (by - ay) * s / steps) // 30))
                    if k not in seen:
                        seen.add(k)
                        self.grid[k].append((wi, i))

    def rank(self, wi):
        return RANK.get(self.ways[wi][1].get("highway"), 0)

    def half_width(self, wi):
        t = self.ways[wi][1]
        try:
            lanes = int(t.get("lanes", 0))
        except ValueError:
            lanes = 0
        r = self.rank(wi)
        if lanes:
            return lanes * 3.4 / 2 + (0.6 if r >= 3 else 0.2)
        return 5.0 if r >= 5 else 4.0 if r >= 3 else 3.3

    def nearest_way(self, e, n, maxd=15.0, min_rank=-1):
        best = None
        ci, cj = int(e // 30), int(n // 30)
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1):
                for wi, i in self.grid.get((ci + di, cj + dj), []):
                    if self.rank(wi) < min_rank:
                        continue
                    (ax, ay), (bx, by) = self.ways[wi][3][i], self.ways[wi][3][i + 1]
                    vx, vy = bx - ax, by - ay
                    L2 = vx * vx + vy * vy or 1.0
                    u = max(0.0, min(1.0, ((e - ax) * vx + (n - ay) * vy) / L2))
                    px, py = ax + vx * u, ay + vy * u
                    d = math.hypot(e - px, n - py)
                    if d <= maxd and (best is None or d < best[0]):
                        best = (d, wi, i, px, py, bearing(ax, ay, bx, by))
        return best

    def legs_at(self, e, n, radius=45.0, reach=25.0, min_rank=1):
        """Road legs leaving a point: [(bearing from point outward, rank, way index, half width)], merged within 25 deg."""
        legs = []
        seen = set()
        ci, cj = int(e // 30), int(n // 30)
        cand = set()
        for di in (-2, -1, 0, 1, 2):
            for dj in (-2, -1, 0, 1, 2):
                for wi, _i in self.grid.get((ci + di, cj + dj), []):
                    cand.add(wi)
        for wi in cand:
            if self.rank(wi) < min_rank or wi in seen:
                continue
            seen.add(wi)
            pts = self.ways[wi][3]
            # closest point on the polyline
            best = None
            acc = 0.0
            for i in range(len(pts) - 1):
                (ax, ay), (bx, by) = pts[i], pts[i + 1]
                vx, vy = bx - ax, by - ay
                L = math.hypot(vx, vy) or 1e-9
                u = max(0.0, min(1.0, ((e - ax) * vx + (n - ay) * vy) / (L * L)))
                d = math.hypot(e - ax - vx * u, n - ay - vy * u)
                if best is None or d < best[0]:
                    best = (d, acc + u * L)
                acc += L
            if best is None or best[0] > 12.0:
                continue
            total = acc
            for sgn in (1, -1):
                s = best[1] + sgn * reach
                if s < 0 or s > total:
                    if (sgn > 0 and total - best[1] < 12) or (sgn < 0 and best[1] < 12):
                        continue
                    s = min(max(s, 0.0), total)
                p = point_at(pts, s)
                if math.hypot(p[0] - e, p[1] - n) < 6:
                    continue
                legs.append((bearing(e, n, p[0], p[1]), self.rank(wi), wi, self.half_width(wi)))
        merged = []
        for leg in sorted(legs, key=lambda x: -x[1]):
            if all(ang_diff(leg[0], m[0]) > 25 for m in merged):
                merged.append(leg)
        return merged


def point_at(pts, s):
    acc = 0.0
    for i in range(len(pts) - 1):
        (ax, ay), (bx, by) = pts[i], pts[i + 1]
        L = math.hypot(bx - ax, by - ay)
        if acc + L >= s and L > 0:
            u = (s - acc) / L
            return ax + (bx - ax) * u, ay + (by - ay) * u
        acc += L
    return pts[-1]


class Ground:
    def __init__(self):
        self.S = C.Surface(use_1m=True)

    def many(self, pts):
        import numpy as np
        if not pts:
            return []
        ll = [C.from_enu(e, n) for e, n in pts]
        h = self.S.sample(np.array([a for a, _ in ll]), np.array([b for _, b in ll]))
        return [int(round(float(v) * 10)) for v in np.atleast_1d(h)]


def in_area(e, n, county_poly):
    from shapely.geometry import Point
    return county_poly.contains(Point(e, n))


# ---------------------------------------------------------------- builders

class Out:
    def __init__(self):
        self.objs = []          # (z, record)
        self.spans = []         # (z, record)
        self.glows = []         # VIIRS ground glow [e, n, rad10] (tall tiles)
        self.counts = defaultdict(int)

    def obj(self, z, typ, e, n, hdg, h, conf, src, extra=None):
        self.objs.append((z, [typ, round(e, 1), round(n, 1), 0, int(round(hdg)) % 360, int(round(h * 10)), conf,
                              SRC[src], extra if extra is not None else 0]))
        self.counts[f"{typ}:{['mapped', 'authoritative', 'inferred'][conf]}"] += 1

    def span(self, z, a, ha, b, hb, ncond, sag, kind, conf, src, arm_a, arm_b, spread):
        self.spans.append((z, [round(a[0], 1), round(a[1], 1), round(ha, 1), round(b[0], 1), round(b[1], 1),
                               round(hb, 1), ncond, sag, kind, conf, SRC[src], int(round(arm_a)) % 360,
                               int(round(arm_b)) % 360, round(spread, 2)]))
        self.counts[f"span:{kind}:{['mapped', 'authoritative', 'inferred'][conf]}"] += 1


def build_power(osm, out, keep):
    """Poles, towers, wires, substations."""
    town = load_norm("tofr-power") if allowed("tofr-power") else []
    town_poles = []
    for f in town:
        p = f["properties"]
        if p["layer"] in ("electric_pole", "telco_rec_pole"):
            e, n = C.enu(f["geometry"]["coordinates"][1], f["geometry"]["coordinates"][0])
            h = pole_height_from_length(p.get("length_ft") or 40)
            town_poles.append({"e": e, "n": n, "h": h, "layer": p["layer"], "asm": (p.get("assembly") or "").lower(),
                               "tf": 1 if p.get("transformer") == "Yes" else 0, "used": False})
    tgrid = defaultdict(list)
    for i, tp in enumerate(town_poles):
        tgrid[(int(tp["e"] // 10), int(tp["n"] // 10))].append(i)

    def town_near(e, n, r=3.0):
        best = None
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1):
                for i in tgrid.get((int(e // 10) + di, int(n // 10) + dj), []):
                    d = math.hypot(town_poles[i]["e"] - e, town_poles[i]["n"] - n)
                    if d <= r and (best is None or d < best[0]):
                        best = (d, i)
        return best[1] if best else None

    faa_tl = []
    for f in load_norm("faa-obstacles"):
        p = f["properties"]
        if p["type"] == "T-L TWR" and p.get("agl_ft"):
            faa_tl.append((*C.enu(f["geometry"]["coordinates"][1], f["geometry"]["coordinates"][0]), p["agl_ft"] * 0.3048))

    support = {}   # node id -> dict
    for wid, t, nids, pts in osm.power_ways:
        volts = parse_volts(t.get("voltage"))
        if t.get("location") in ("underground", "underwater") or t.get("power") == "cable":
            continue
        trans = t.get("power") == "line" and volts >= 69000
        for k, (nid, p) in enumerate(zip(nids, pts)):
            s = support.setdefault(nid, {"e": p[0], "n": p[1], "volts": 0, "trans": False, "brs": [], "lines": 0})
            s["volts"] = max(s["volts"], volts)
            s["trans"] = s["trans"] or trans
            s["lines"] += 1
            if k > 0:
                s["brs"].append(bearing(pts[k - 1][0], pts[k - 1][1], p[0], p[1]))
            if k < len(pts) - 1:
                s["brs"].append(bearing(p[0], p[1], pts[k + 1][0], pts[k + 1][1]))
    # standalone OSM poles/towers (not on a mapped line) still get placed
    for nid, tg in osm.node_tags.items():
        if tg.get("power") in ("pole", "tower", "portal") and nid not in support:
            e, n = osm.nodes[nid]
            support[nid] = {"e": e, "n": n, "volts": 0, "trans": tg.get("power") == "tower", "brs": [], "lines": 0}
    n_town_matched = 0
    for nid, s in support.items():
        if not keep(s["e"], s["n"]):
            s["skip"] = True
            continue
        tg = osm.node_tags.get(nid, {})
        kind = tg.get("power")
        brs = s["brs"]
        arm = bisector(brs[0], brs[-1]) if len(brs) >= 2 else ((brs[0] + 90) % 360 if brs else 0.0)
        s["arm"] = arm
        tagged = kind in ("pole", "tower", "portal")
        if s["trans"] or kind == "tower":
            h, hsrc = tower_default_height(s["volts"] or 138000), "default"
            for fe, fn, fh in faa_tl:
                if math.hypot(fe - s["e"], fn - s["n"]) <= 50:
                    h, hsrc = fh, "faa"
                    break
            s["h"] = h
            design = tg.get("design") or ("lattice" if (s["volts"] >= 230000 or kind == "tower") else "pole")
            if design not in ("h-frame", "lattice", "monopolar", "pole", "portal"):
                design = "lattice"
            s["spread"] = 9.0 if s["volts"] >= 345000 else 5.0 if design != "pole" else 2.2
            out.obj(TALL_Z, "twr", s["e"], s["n"], arm, h, MAPPED if tagged else INFERRED, "osm-power",
                    {"kv": round(s["volts"] / 1000, 1), "d": design, "hs": hsrc})
        else:
            ti = town_near(s["e"], s["n"], 6.0 if s["lines"] else 8.0)
            if ti is not None:
                tp = town_poles[ti]
                tp["used"] = True
                n_town_matched += 1
                s["h"] = tp["h"]
                out.obj(FURN_Z, "pole", s["e"], s["n"], arm, tp["h"], AUTH, "tofr-power",
                        {"a": asm_code(tp["asm"], tp["layer"]), "tf": tp["tf"]})
            else:
                s["h"] = 13.0 if s["volts"] >= 34500 else 11.0
                out.obj(FURN_Z, "pole", s["e"], s["n"], arm, s["h"], MAPPED if tagged else INFERRED, "osm-power",
                        {"a": "3" if s["volts"] >= 34500 else "1", "tf": 1 if tg.get("transformer") else 0})
            s["spread"] = 1.0
    # spans along mapped lines
    for wid, t, nids, pts in osm.power_ways:
        if t.get("location") in ("underground", "underwater") or t.get("power") == "cable":
            continue
        volts = parse_volts(t.get("voltage"))
        trans = t.get("power") == "line" and volts >= 69000
        try:
            cables = int(str(t.get("cables", "")).split(";")[0])
        except ValueError:
            cables = 0
        try:
            circuits = int(str(t.get("circuits", "1")).split(";")[0])
        except ValueError:
            circuits = 1
        ncond = cables or (3 * max(1, circuits) if trans else 3 if t.get("power") == "line" else 2)
        ncond = max(1, min(ncond, 12))
        for k in range(len(nids) - 1):
            a, b = support.get(nids[k]), support.get(nids[k + 1])
            if not a or not b or a.get("skip") or b.get("skip"):
                continue
            L = math.hypot(b["e"] - a["e"], b["n"] - a["n"])
            if L < 2 or L > 900:
                continue
            if trans:
                ha, hb = a["h"] * 0.78, b["h"] * 0.78
                kind, z, sag = "t", TALL_Z, 0.04
            else:
                ha, hb = a["h"] - 0.5, b["h"] - 0.5
                kind, z, sag = "d", WIRE_Z, 0.025
            spread = min(a.get("spread", 1.0), b.get("spread", 1.0))
            out.span(z, (a["e"], a["n"]), ha, (b["e"], b["n"]), hb, ncond, sag, kind, MAPPED, "osm-power",
                     a.get("arm", 0), b.get("arm", 0), spread)
    # town poles not on a mapped line: placed at their real position and height; connections only inferred
    free = [tp for tp in town_poles if not tp["used"] and keep(tp["e"], tp["n"])]
    roads = osm
    edges = set()
    fgrid = defaultdict(list)
    for i, tp in enumerate(free):
        fgrid[(int(tp["e"] // 60), int(tp["n"] // 60))].append(i)
    arms = {}
    for i, tp in enumerate(free):
        cands = []
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1):
                for j in fgrid.get((int(tp["e"] // 60) + di, int(tp["n"] // 60) + dj), []):
                    if j == i:
                        continue
                    q = free[j]
                    d = math.hypot(q["e"] - tp["e"], q["n"] - tp["n"])
                    if 5 < d <= 60:
                        cands.append((d, j))
        cands.sort()
        picked = []
        for d, j in cands:
            q = free[j]
            mid = ((tp["e"] + q["e"]) / 2, (tp["n"] + q["n"]) / 2)
            w = roads.nearest_way(mid[0], mid[1], 25.0)
            if not w:
                continue
            b = bearing(tp["e"], tp["n"], q["e"], q["n"])
            if axis_diff(b, w[5]) >= 25:
                continue
            if any(ang_diff(b, pb) < 60 for pb in picked):
                continue
            picked.append(b)
            edges.add((min(i, j), max(i, j)))
            if len(picked) >= 2:
                break
        arms[i] = picked
    for i, tp in enumerate(free):
        pk = arms.get(i, [])
        arm = bisector(pk[0], (pk[1] + 180) % 360) if len(pk) >= 2 else ((pk[0] + 90) % 360 if pk else 0.0)
        tp["arm"] = arm
        out.obj(FURN_Z, "pole", tp["e"], tp["n"], arm, tp["h"], AUTH, "tofr-power",
                {"a": asm_code(tp["asm"], tp["layer"]), "tf": tp["tf"]})
    for i, j in edges:
        a, b = free[i], free[j]
        ncond = 3 if "three" in a["asm"] and "three" in b["asm"] else 2
        kind = "c" if a["layer"] == "telco_rec_pole" and b["layer"] == "telco_rec_pole" else "d"
        ha = a["h"] - (2.5 if kind == "c" else 0.5)
        hb = b["h"] - (2.5 if kind == "c" else 0.5)
        out.span(WIRE_Z, (a["e"], a["n"]), ha, (b["e"], b["n"]), hb, 1 if kind == "c" else ncond, 0.025, kind,
                 INFERRED, "tofr-power", a["arm"], b["arm"], 0.0 if kind == "c" else 1.0)
    # decorative light poles (town) and OSM street lamps
    for f in town:
        p = f["properties"]
        if p["layer"] == "decorative_light_pole":
            e, n = C.enu(f["geometry"]["coordinates"][1], f["geometry"]["coordinates"][0])
            if keep(e, n):
                w = osm.nearest_way(e, n, 30.0)
                out.obj(FURN_Z, "lamp", e, n, bearing(e, n, w[3], w[4]) if w else 0, 4.3, AUTH, "tofr-power",
                        {"k": "deco", "b": 1 if p.get("banner_now") == "Y" else 0})
    for nid, tg in osm.node_tags.items():
        if tg.get("highway") == "street_lamp":
            e, n = osm.nodes[nid]
            if keep(e, n):
                w = osm.nearest_way(e, n, 30.0)
                out.obj(FURN_Z, "lamp", e, n, bearing(e, n, w[3], w[4]) if w else 0, 8.0, MAPPED, "osm-traffic-control",
                        {"k": "street"})
    # substations: OSM polygons (fenced pads), town points not covered by one
    from shapely.geometry import shape
    subs = []
    for f in load_norm("osm-power"):
        p = f["properties"]
        if p.get("power") == "substation" and f["geometry"]["type"] in ("Polygon", "MultiPolygon"):
            from shapely.ops import transform
            g = transform(lambda x, y, z=None: C.enu(y, x), shape(f["geometry"]))
            c = g.centroid
            if not keep(c.x, c.y):
                continue
            rect = g.minimum_rotated_rectangle
            xs = list(rect.exterior.coords)
            l1 = math.dist(xs[0], xs[1])
            l2 = math.dist(xs[1], xs[2])
            hdg = bearing(xs[0][0], xs[0][1], xs[1][0], xs[1][1])
            subs.append((c.x, c.y))
            out.obj(FURN_Z, "sub", c.x, c.y, hdg, 3.0, MAPPED, "osm-power",
                    {"w": round(min(l1, 250), 1), "l": round(min(l2, 250), 1), "kv": round(parse_volts(p.get("voltage")) / 1000, 1)})
    for f in town:
        p = f["properties"]
        if p["layer"] == "substation":
            e, n = C.enu(f["geometry"]["coordinates"][1], f["geometry"]["coordinates"][0])
            if keep(e, n) and all(math.hypot(e - a, n - b) > 100 for a, b in subs):
                out.obj(FURN_Z, "sub", e, n, 0, 3.0, AUTH, "tofr-power", {"w": 30, "l": 24, "kv": 0, "sz": "inferred"})
    return {"supports": len(support), "town_poles": len(town_poles), "town_matched_to_osm": n_town_matched,
            "town_free": len(free), "inferred_town_edges": len(edges)}


def asm_code(asm, layer):
    if layer == "telco_rec_pole":
        return "c"
    if "three" in asm:
        return "3"
    if "two" in asm or "v-phase" in asm:
        return "2"
    if "service" in asm or "secondary" in asm:
        return "s"
    return "1"


def build_signals(osm, out, keep):
    """Signal intersections: OSM traffic_signals nodes clustered within 40 m, plus VDOT signals not near one."""
    pts = [(osm.nodes[nid], nid) for nid, tg in osm.node_tags.items() if tg.get("highway") == "traffic_signals"]
    clusters = []
    for (e, n), nid in pts:
        for c in clusters:
            if math.hypot(c["e"] - e, c["n"] - n) <= 40:
                c["m"].append((e, n))
                c["e"] = sum(p[0] for p in c["m"]) / len(c["m"])
                c["n"] = sum(p[1] for p in c["m"]) / len(c["m"])
                break
        else:
            clusters.append({"e": e, "n": n, "m": [(e, n)], "src": "osm-traffic-control", "conf": MAPPED})
    n_osm = len(clusters)
    for f in (load_norm("vdot-traffic-signals") if allowed("vdot-traffic-signals") else []):
        p = f["properties"]
        if p.get("status") not in (None, "Active"):
            continue
        e, n = C.enu(f["geometry"]["coordinates"][1], f["geometry"]["coordinates"][0])
        if all(math.hypot(c["e"] - e, c["n"] - n) > 40 for c in clusters):
            clusters.append({"e": e, "n": n, "m": [(e, n)], "src": "vdot-traffic-signals", "conf": AUTH})
    placed = 0
    heads = 0
    no_legs = 0
    for ci, c in enumerate(clusters):
        if not keep(c["e"], c["n"]):
            continue
        legs = osm.legs_at(c["e"], c["n"])
        if len(legs) < 2:
            no_legs += 1
            continue
        main_axis = legs[0][0]
        offset = (ci * 37.0) % 90.0
        placed += 1
        out.obj(FURN_FAR, "sigx", c["e"], c["n"], main_axis, 6.4, c["conf"], c["src"], {"n": len(legs), "o": round(offset, 1)})
        for b, rank, wi, hw in legs:
            d = (b + 180.0) % 360.0          # approaching traffic heads toward the centre
            group = 0 if axis_diff(b, main_axis) < 45 else 1
            R = 9.0 + max(hw, 3.5)
            de, dn = dir_of(d)
            re_, rn = right_of(d)
            W = hw + 2.0
            pe, pn = c["e"] + de * R + re_ * W, c["n"] + dn * R + rn * W
            arm = min(12.0, W + hw * 0.6)
            nheads = 2 if hw >= 4.5 else 1
            heads += nheads
            out.obj(FURN_Z, "sig", pe, pn, b, 6.4, c["conf"], c["src"], {"arm": round(arm, 1), "g": group,
                                                                          "o": round(offset, 1), "nh": nheads})
    return {"clusters": len(clusters), "osm_clusters": n_osm, "placed": placed, "no_legs": no_legs, "heads": heads,
            "centres": [(round(c["e"], 1), round(c["n"], 1)) for c in clusters]}


def sign_for_node(osm, nid, direction=None):
    """Place a sign controlling traffic at OSM node nid. Returns [(e, n, face_bearing)] (possibly empty)."""
    e, n = osm.nodes[nid]
    lst = osm.node_ways.get(nid, [])
    out = []
    if not lst:
        w = osm.nearest_way(e, n, 15.0)
        if not w:
            return out
        _d, wi, i, px, py, br = w
        nids, pts = osm.ways[wi][2], osm.ways[wi][3]
        travel = br if direction != "backward" else (br + 180) % 360
        hw = osm.half_width(wi)
        re_, rn = right_of(travel)
        return [(px + re_ * (hw + 1.2), py + rn * (hw + 1.2), (travel + 180) % 360)]
    if nid in osm.junction and direction not in ("forward", "backward"):
        # sign tagged on the junction itself: control the lower-ranked approaches
        top = max(osm.rank(wi) for wi, _ in lst)
        for wi, i in lst:
            if osm.rank(wi) >= top and len(lst) > 1:
                continue
            pts = osm.ways[wi][3]
            for j in (i - 1, i + 1):
                if 0 <= j < len(pts):
                    b = bearing(e, n, pts[j][0], pts[j][1])     # leg outward
                    travel = (b + 180) % 360
                    hw = osm.half_width(wi)
                    de, dn = dir_of(b)
                    re_, rn = right_of(travel)
                    out.append((e + de * 4 + re_ * (hw + 1.2), n + dn * 4 + rn * (hw + 1.2), b))
        return out
    wi, i = lst[0]
    nids, pts = osm.ways[wi][2], osm.ways[wi][3]
    if direction == "forward" and i > 0:
        travel = bearing(pts[i - 1][0], pts[i - 1][1], e, n)
    elif direction == "backward" and i < len(pts) - 1:
        travel = bearing(pts[i + 1][0], pts[i + 1][1], e, n)
    else:
        # toward the nearest junction along the way
        best = None
        acc = 0.0
        for j in range(i + 1, len(nids)):
            acc += math.dist(pts[j - 1], pts[j])
            if nids[j] in osm.junction:
                best = (acc, 1)
                break
        acc = 0.0
        for j in range(i - 1, -1, -1):
            acc += math.dist(pts[j + 1], pts[j])
            if nids[j] in osm.junction:
                if best is None or acc < best[0]:
                    best = (acc, -1)
                break
        if best is None:
            return out
        if best[1] > 0 and i > 0:
            travel = bearing(pts[i - 1][0], pts[i - 1][1], e, n)
        elif best[1] > 0:
            travel = bearing(e, n, pts[i + 1][0], pts[i + 1][1])
        elif i < len(pts) - 1:
            travel = bearing(pts[i + 1][0], pts[i + 1][1], e, n)
        else:
            travel = bearing(e, n, pts[i - 1][0], pts[i - 1][1])
    hw = osm.half_width(wi)
    re_, rn = right_of(travel)
    return [(e + re_ * (hw + 1.2), n + rn * (hw + 1.2), (travel + 180) % 360)]


def build_signs(osm, out, keep, signal_centres):
    counts = defaultdict(int)
    for nid, tg in osm.node_tags.items():
        h = tg.get("highway")
        if h not in ("stop", "give_way"):
            continue
        e, n = osm.nodes[nid]
        if not keep(e, n):
            continue
        for se, sn, face in sign_for_node(osm, nid, tg.get("direction")):
            typ = "stop" if h == "stop" else "yield"
            out.obj(FURN_Z, typ, se, sn, face, 2.4, MAPPED, "osm-traffic-control",
                    {"all": 1} if tg.get("stop") == "all" else 0)
            counts[typ] += 1
    # inferred stop signs at untagged junctions whose roads differ in class (minor approaches only)
    ja = json.load(open(os.path.join(SOURCES, "osm-traffic-control", "junction-analysis.json")))
    jgrid = {}
    for nid in osm.junction:
        e, n = osm.nodes[nid]
        jgrid.setdefault((int(e // 5), int(n // 5)), []).append(nid)
    for j in ja["junctions"]:
        if j["control"] or len(set(j["ranks"])) < 2:
            continue
        e, n = C.enu(j["lat"], j["lon"])
        if not keep(e, n) or any(math.hypot(e - a, n - b) < 40 for a, b in signal_centres):
            continue
        nid = None
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1):
                for q in jgrid.get((int(e // 5) + di, int(n // 5) + dj), []):
                    if math.dist(osm.nodes[q], (e, n)) < 1.5:
                        nid = q
        if nid is None:
            counts["inferred_unmatched"] += 1
            continue
        lst = osm.node_ways[nid]
        top = max(osm.rank(wi) for wi, _ in lst)
        for wi, i in lst:
            r = osm.rank(wi)
            if r >= top or r < 0:
                continue
            t = osm.ways[wi][1]
            pts = osm.ways[wi][3]
            for jj in (i - 1, i + 1):
                if not (0 <= jj < len(pts)):
                    continue
                ow = t.get("oneway")
                if (ow == "yes" and jj > i) or (ow == "-1" and jj < i):
                    continue           # traffic on this leg flows away from the junction
                b = bearing(e, n, pts[jj][0], pts[jj][1])
                travel = (b + 180) % 360
                hw = osm.half_width(wi)
                de, dn = dir_of(b)
                re_, rn = right_of(travel)
                back = 3.0 + osm.half_width(lst[0][0]) + 2.0
                out.obj(FURN_Z, "stop", e + de * back + re_ * (hw + 1.2), n + dn * back + rn * (hw + 1.2), b, 2.4,
                        INFERRED, "osm-traffic-control", 0)
                counts["stop_inferred"] += 1
    # crosswalk paint at marked OSM crossings that sit on a car road
    for nid, tg in osm.node_tags.items():
        if tg.get("highway") != "crossing":
            continue
        mk = tg.get("crossing:markings")
        cr = tg.get("crossing")
        marked = (mk not in (None, "no")) or cr in ("marked", "zebra", "traffic_signals", "uncontrolled")
        if not marked or cr == "unmarked" or mk == "no":
            continue
        e, n = osm.nodes[nid]
        if not keep(e, n):
            continue
        lst = [(wi, i) for wi, i in osm.node_ways.get(nid, []) if osm.rank(wi) >= 0]
        if not lst:
            continue
        wi, i = lst[0]
        pts = osm.ways[wi][3]
        a, b = pts[max(0, i - 1)], pts[min(len(pts) - 1, i + 1)]
        out.obj(FURN_Z, "xw", e, n, bearing(a[0], a[1], b[0], b[1]), 0.0, MAPPED, "osm-traffic-control",
                {"w": round(osm.half_width(wi) * 2, 1), "k": "zebra" if mk in ("zebra", "yes", None) else "lines"})
        counts["crosswalk"] += 1
    return dict(counts)


def build_rail_crossings(osm, out, keep):
    lc = [(osm.nodes[nid], nid) for nid, tg in osm.node_tags.items() if tg.get("railway") == "level_crossing"]
    counts = defaultdict(int)
    used = set()
    for f in load_norm("fra-crossings"):
        p = f["properties"]
        if p.get("crossingposition") != "At Grade" or p.get("crossingclosed") == "Yes":
            continue
        e, n = C.enu(f["geometry"]["coordinates"][1], f["geometry"]["coordinates"][0])
        if not keep(e, n):
            continue
        best = None
        for (le, ln), nid in lc:
            d = math.hypot(le - e, ln - n)
            if d <= 60 and nid not in used and (best is None or d < best[0]):
                best = (d, nid)
        if best:
            used.add(best[1])
            e, n = osm.nodes[best[1]]
            lst = osm.node_ways.get(best[1], [])
            counts["matched_osm"] += 1
        else:
            lst = []
        if lst:
            wi, i = lst[0]
            pts = osm.ways[wi][3]
            a, b = pts[max(0, i - 1)], pts[min(len(pts) - 1, i + 1)]
            road_b = bearing(a[0], a[1], b[0], b[1])
            hw = osm.half_width(wi)
        else:
            w = osm.nearest_way(e, n, 40.0, min_rank=0)
            if not w:
                counts["no_road"] += 1
                continue
            road_b, hw = w[5], osm.half_width(w[1])
            e, n = w[3], w[4]
        gates = int(p.get("countroadwaygatearms") or 0)
        lights = int(p.get("countflashinglightpair") or 0) + int(p.get("countmastmountedflashinglight") or 0)
        public = p.get("crossingtype") == "Public"
        for travel in (road_b, (road_b + 180) % 360):
            de, dn = dir_of(travel)
            re_, rn = right_of(travel)
            back = 7.0
            pe, pn = e - de * back + re_ * (hw + 1.5), n - dn * back + rn * (hw + 1.5)
            out.obj(FURN_Z, "rx", pe, pn, (travel + 180) % 360, 3.8, AUTH, "fra-crossings",
                    {"gate": 1 if gates else 0, "fl": 1 if (lights or gates) else 0, "id": p["crossingid"],
                     "st": 1 if (not public and int(p.get("numberstopsigns") or 0)) else 0, "w": round(hw * 2, 1),
                     "ce": round(e, 1), "cn": round(n, 1)})
            counts["assemblies"] += 1
        out.obj(FURN_FAR, "rxx", e, n, road_b, 3.8, AUTH, "fra-crossings", {"gate": 1 if gates else 0, "id": p["crossingid"]})
        counts["crossings"] += 1
        counts["with_gates"] += 1 if gates else 0
    return dict(counts)


def build_speed_signs(out, keep, county_m):
    """Speed-limit signs: real VDOT values, positions by rule (inferred): 40 m into each run of equal limit along
    a route, then every 1.6 km (1 mi); both directions unless the route is directional (NB/SB/EB/WB)."""
    from shapely.geometry import LineString
    from shapely.ops import linemerge, unary_union
    runs = defaultdict(list)
    if not allowed("vdot-speed-limits"):
        return {"signs": 0, "held": "vdot-speed-limits terms unclear"}
    for f in load_norm("vdot-speed-limits"):
        p = f["properties"]
        r = p.get("route") or ""
        if "RMP" in r or not p.get("mph"):
            continue
        g = f["geometry"]
        lines = [g["coordinates"]] if g["type"] == "LineString" else g["coordinates"]
        for ln in lines:
            m = [C.enu(lat, lng) for lng, lat, *_ in ln]
            if len(m) >= 2:
                runs[(r.split()[1] if len(r.split()) > 1 else r, p["mph"])].append(LineString(m))
    n_signs = 0
    for (route, mph), ls in runs.items():
        u = unary_union(ls)
        merged = u if u.geom_type == "LineString" else linemerge(u)
        parts = [merged] if merged.geom_type == "LineString" else list(merged.geoms)
        directional = route[-2:] in ("NB", "SB", "EB", "WB")
        for part in parts:
            L = part.length
            if L < 120:
                continue
            for rev in ((False,) if directional else (False, True)):
                g = LineString(list(part.coords)[::-1]) if rev else part
                s = 40.0
                while s < L - 40:
                    p0 = g.interpolate(s)
                    p1 = g.interpolate(min(L, s + 5))
                    travel = bearing(p0.x, p0.y, p1.x, p1.y)
                    re_, rn = right_of(travel)
                    off = 6.5 if mph >= 45 else 5.0
                    e, n = p0.x + re_ * off, p0.y + rn * off
                    if keep(e, n):
                        out.obj(FURN_Z, "spd", e, n, (travel + 180) % 360, 2.3, INFERRED, "vdot-speed-limits", {"v": mph})
                        n_signs += 1
                    s += 1609.344
    return {"signs": n_signs, "runs": len(runs)}


VIIRS = C.env_path("COUNTY_SIM_VIIRS", "inputs/viirs/vnl_2025_warren.npz")


def build_nightlights(out, keep, min_rad=1.5):
    """VIIRS VNL V2.2 2025 annual average radiance (15 arc-second cells, about 460 m): one ground-glow record per
    cell brighter than min_rad nW/cm2/sr, [e, n, radiance x 10], placed in the tall tiles (shown at night)."""
    import numpy as np
    if not os.path.exists(VIIRS):
        return {"cells": 0, "note": "VIIRS file not found"}
    z = np.load(VIIRS)
    rad = z["rad"]
    dx, _b, x0, _d, dy, y0 = [float(v) for v in z["transform"]]
    n = 0
    for r, c in zip(*np.nonzero(rad > min_rad)):
        lng = x0 + (c + 0.5) * dx
        lat = y0 + (r + 0.5) * dy
        e, nn = C.enu(lat, lng)
        if keep(e, nn):
            out.glows.append([round(e, 1), round(nn, 1), int(round(float(rad[r, c]) * 10))])
            n += 1
    return {"cells": n, "min_rad": min_rad, "cell_deg": dx}


def build_towers(osm, out, keep):
    """Communication towers: FCC ASR (height) > FAA obstacle (height) > OSM mast/tower (45 m default, inferred)."""
    placed = []
    counts = defaultdict(int)
    for f in load_norm("fcc-asr"):
        p = f["properties"]
        if p.get("status") not in ("C", "G") or p.get("type") == "TREE" or not p.get("overall_agl_m"):
            continue
        e, n = C.enu(f["geometry"]["coordinates"][1], f["geometry"]["coordinates"][0])
        if not keep(e, n):
            continue
        t = p.get("type", "TOWER")
        kind = "lattice" if t == "LTOWER" else "guyed" if t == "GTOWER" else "monopole" if t in ("MTOWER", "MAST") else "lattice"
        h = float(p["overall_agl_m"])
        lit = 1 if (p.get("paint_light") or "NONE").upper() != "NONE" or h > 60.96 else 0
        out.obj(TALL_Z, "mast", e, n, 0, h, AUTH, "fcc-asr", {"k": kind, "lit": lit, "reg": p.get("reg_no")})
        placed.append((e, n))
        counts["fcc"] += 1
    for f in load_norm("faa-obstacles"):
        p = f["properties"]
        if p["type"] not in ("TOWER", "POLE") or not p.get("agl_ft"):
            continue
        e, n = C.enu(f["geometry"]["coordinates"][1], f["geometry"]["coordinates"][0])
        if not keep(e, n) or any(math.hypot(e - a, n - b) < 100 for a, b in placed):
            continue
        h = p["agl_ft"] * 0.3048
        lit = 1 if p.get("lighting") in ("R", "D", "H", "M", "S", "F", "C", "W", "L") else 0
        out.obj(TALL_Z, "mast", e, n, 0, h, AUTH, "faa-obstacles", {"k": "lattice" if h > 60 else "monopole", "lit": lit,
                                                                    "oas": p.get("oas")})
        placed.append((e, n))
        counts["faa"] += 1
    for nid, tg in osm.node_tags.items():
        mm = tg.get("man_made")
        if not ((mm == "mast") or (mm == "tower" and tg.get("tower:type") == "communication")):
            continue
        e, n = osm.nodes[nid]
        if not keep(e, n) or any(math.hypot(e - a, n - b) < 100 for a, b in placed):
            continue
        try:
            h = float(str(tg.get("height", "")).replace("m", "").strip())
            conf = MAPPED
        except ValueError:
            h, conf = 45.0, INFERRED
        out.obj(TALL_Z, "mast", e, n, 0, h, conf, "osm-structures", {"k": "monopole" if mm == "mast" else "lattice",
                                                                    "lit": 1 if h > 60.96 else 0})
        placed.append((e, n))
        counts["osm"] += 1
    return dict(counts)


def build_water_tanks(out, keep):
    """Water towers and storage tanks: OSM man_made=water_tower / storage_tank (sources/osm-structures), sized from the
    USGS 3DEP lidar profiles recorded in build/water_tanks_lidar.json (tools/landmarks/ept_tanks.py, tank_profiles.py):
    kind legs / multi / pedestal / ground, top height, tank radius and bottom. Without a lidar reading: water_tower =
    4-leg elevated 35 m, storage_tank = ground tank 10 m, radius from the OSM outline (inferred). Names only when OSM
    has one."""
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "water_tanks_lidar.json")) as fh:
        lid = json.load(fh)["tanks"]
    counts = defaultdict(int)
    for f in load_norm("osm-structures"):
        tg = f["properties"]
        mm = tg.get("man_made")
        if mm not in ("water_tower", "storage_tank"):
            continue
        g = f["geometry"]
        if g["type"] == "Point":
            lon, lat = g["coordinates"]
            osm_r = None
        else:
            ring = g["coordinates"][0][:-1]
            lon, lat = sum(q[0] for q in ring) / len(ring), sum(q[1] for q in ring) / len(ring)
            e0, n0 = C.enu(lat, lon)
            osm_r = max(math.hypot(*(a - b for a, b in zip(C.enu(q[1], q[0]), (e0, n0)))) for q in ring)
        e, n = C.enu(lat, lon)
        L = lid.get(tg["osm"])
        if L:
            e, n = e + L.get("de", 0.0), n + L.get("dn", 0.0)
            k, h, r, base, conf = L["kind"], float(L["h"]), float(L["r"]), float(L.get("b", 0.0)), MAPPED
        else:
            k = "legs" if mm == "water_tower" else "ground"
            h = 35.0 if k == "legs" else 10.0
            r = osm_r if osm_r else (4.0 if k == "legs" else 8.0)
            base, conf = (h - 10.0 if k == "legs" else 0.0), INFERRED
        if not keep(e, n):
            continue
        ex = {"k": k, "r": round(r, 1), "b": round(base, 1), "osm": tg["osm"]}
        if tg.get("name"):
            ex["name"] = tg["name"]
        out.obj(TALL_Z, "wt", e, n, 0, h, conf, "osm-structures", ex)
        counts[f"{mm}:{k}:{'lidar' if conf == MAPPED else 'default'}"] += 1
    return dict(counts)


# ---------------------------------------------------------------- tiling

def write_tiles(out, root, ground):
    """Bin objects by their position and spans by their midpoint; fill ground heights; write JSON tiles."""
    import numpy as np  # noqa: F401
    # far zooms: thinned copies made from the full-detail records
    for z, rec in list(out.objs):
        if z == TALL_Z and rec[0] == "mast":
            out.objs.append((TALL_FAR, list(rec)))
            out.counts["far:mast"] += 1
        elif z == TALL_Z and rec[0] == "wt":
            out.objs.append((TALL_FAR, list(rec)))
            out.counts["far:wt"] += 1
        elif z == FURN_Z and rec[0] == "sub":
            out.objs.append((FURN_FAR, list(rec)))
            out.counts["far:sub"] += 1
    for z, s in list(out.spans):
        if z == TALL_Z and s[8] == "t":
            c = list(s)
            c[6], c[8], c[13] = 1, "T", 0.0        # one conductor at the attachment height, no shield wire
            out.spans.append((TALL_FAR, c))
            out.counts["far:span"] += 1
    agg = {}
    for e, n, r10 in out.glows:
        k = (int(e // 920), int(n // 920))
        a = agg.setdefault(k, [0.0, 0.0, 0, 0])
        a[0] += e * r10; a[1] += n * r10; a[2] += r10; a[3] += 1
    far_glows = [[round(a[0] / a[2], 1), round(a[1] / a[2], 1), int(a[2] / a[3])] for a in agg.values() if a[2] > 0]
    gz = ground.many([(r[1], r[2]) for _z, r in out.objs])
    for (_z, r), g in zip(out.objs, gz):
        r[3] = g
    bins = defaultdict(lambda: {"o": [], "s": []})
    for z, r in out.objs:
        layer, z = layer_z(z, "furn")
        la, lo = C.from_enu(r[1], r[2])
        x, y = C.latlng_to_tile(la, lo, z)
        bins[(layer, z, x, y)]["o"].append(r)
    for z, s in out.spans:
        layer, z = layer_z(z, "wire")
        la, lo = C.from_enu((s[0] + s[3]) / 2, (s[1] + s[4]) / 2)
        x, y = C.latlng_to_tile(la, lo, z)
        bins[(layer, z, x, y)]["s"].append(s)
    for gl in far_glows:
        la, lo = C.from_enu(gl[0], gl[1])
        x, y = C.latlng_to_tile(la, lo, TALL_FAR_Z)
        bins[("tall", TALL_FAR_Z, x, y)].setdefault("g", []).append(gl)
    for gl in out.glows:
        la, lo = C.from_enu(gl[0], gl[1])
        x, y = C.latlng_to_tile(la, lo, TALL_Z)
        bins[("tall", TALL_Z, x, y)].setdefault("g", []).append(gl)
    stats = defaultdict(lambda: {"tiles": 0, "bytes": 0, "objects": 0, "spans": 0, "glow": 0})
    for (layer, z, x, y), d in bins.items():
        doc = {"z": z, "x": x, "y": y}
        if d["o"]:
            doc["o"] = d["o"]
        if d["s"]:
            doc["s"] = d["s"]
        if d.get("g"):
            doc["g"] = d["g"]
        b = json.dumps(doc, separators=(",", ":")).encode()
        C.write_bytes(os.path.join(root, layer, str(z), str(x), f"{y}.json"), b)
        st = stats[f"{layer}/{z}"]
        st["glow"] += len(d.get("g", []))
        st["tiles"] += 1
        st["bytes"] += len(b)
        st["objects"] += len(d["o"])
        st["spans"] += len(d["s"])
        st["max_tile_bytes"] = max(st.get("max_tile_bytes", 0), len(b))
    return dict(stats)


def build_all(root):
    import shutil
    from shapely.ops import transform
    t0 = time.time()
    for layer in ("furn", "wire", "tall"):
        shutil.rmtree(os.path.join(root, layer), ignore_errors=True)
    county = transform(lambda x, y: C.enu(y, x), C.county_polygon()).buffer(2000)
    from shapely.prepared import prep
    from shapely.geometry import Point
    cp = prep(county)

    def keep(e, n):
        return cp.contains(Point(e, n))

    osm = Osm()
    out = Out()
    info = {"held_sources": sorted(d for d in HELD_SOURCES if not allowed(d)), "power": build_power(osm, out, keep)}
    import markers      # aviation markers on transmission spans: FAA DOF entries first, else inferred per the AC
    info["markers"] = markers.mark_spans(out, SOURCES, TALL_Z, C.Surface())
    sig = build_signals(osm, out, keep)
    centres = sig.pop("centres")
    info["signals"] = sig
    info["signs"] = build_signs(osm, out, keep, centres)
    info["rail_crossings"] = build_rail_crossings(osm, out, keep)
    info["speed_signs"] = build_speed_signs(out, keep, county)
    info["towers"] = build_towers(osm, out, keep)
    info["nightlights"] = build_nightlights(out, keep)
    info["water_tanks"] = build_water_tanks(out, keep)
    info["counts"] = dict(sorted(out.counts.items()))
    info["tiles"] = write_tiles(out, root, Ground())
    info["seconds"] = round(time.time() - t0, 1)
    C.write_json(os.path.join(C.DATA, "objects-build.json"), info)
    print(json.dumps(info, indent=1))
    return info


if __name__ == "__main__":
    build_all(C.TILES)
