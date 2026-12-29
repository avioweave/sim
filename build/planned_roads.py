"""Paper streets: county E911 centrelines that are not built (yet), so the sim does not draw them as finished roads.

  .venv/bin/python build/planned_roads.py            # writes <DATA>/planned-roads.json, prints a summary
  .venv/bin/python build/planned_roads.py --report   # also prints every flagged street with evidence

The county E911 road centrelines (our road layer) include streets that exist only on a recorded plat: a new
subdivision gets its street names and centrelines before any grading starts. This module checks every E911 line part
("segment") against public evidence we already hold and gives it a status:

  real                drawn as before
  planned             nothing built: no addresses, no mapped road, no buildings, the aerial shows no pavement
  under_construction  graded / bare soil on the aerial, an OSM highway=construction way, or a manual override
                      (build/planned_roads_overrides.json)

Evidence per segment (all public; nothing here is fetched, the run is deterministic for the same inputs):
  addresses   street-name matches in the NAD (US DOT, public domain) and the VGIN address points, for the whole street
              and within ADDR_NEAR_M of this segment
  osm         share of 5 m samples within OSM_NEAR_M of an OSM car road (motorway .. residential, unclassified,
              living_street, links), of any service/track way, of footway/path only; OSM construction/proposed tags
  buildings   Overture footprints (OSM + Microsoft ML, ODbL) with a centroid within BLD_NEAR_M of the segment
  imagery     VBMP most recent orthoimagery (VGIN public tiles, z17 ~0.9 m/px, cached tiles only) sampled along the
              centreline: share of samples that look paved (grey: low chroma, mid brightness) versus soil (bright,
              warm, red > blue by a margin) versus anything else (grass, trees, shadow)
  plat        tax parcels touching the segment whose plat was recorded within PLAT_RECENT_DAYS of the parcel fetch
              (Warren County GIS, terms silent: shown in the private report only, never used in the decision)

Licensing: only the per-segment status ships (as a road attribute in the vec tiles); no address, parcel or count is
published. VGIN address points (terms: "cartographic use and analysis only") are used for analysis only, and only
in the safe direction: an address there keeps a street real, it can never hide one.

Decision (a street is judged as a whole first, then each segment):
  1. Candidate when the street has no address in either source AND the segment's OSM car-road share < OSM_REAL_SHARE
     AND it has at most BLD_MAX buildings near it.
  2. A manual override names the street (and optionally a bbox) -> that status, with the quote recorded.
  3. Candidate with an OSM construction/proposed way along it -> under_construction.
  4. Candidate whose imagery paved share >= IMG_PAVED_REAL -> real (the aerial shows a road even if nobody lives there
     yet, e.g. a finished but empty subdivision street or a private lane).
  5. Candidate with no OSM way of any kind (or footway/path only) along it -> planned; soil share >= IMG_SOIL_UC
     makes it under_construction instead.
  6. Candidate with OSM service/track along it -> real but "check" (a lane exists in OSM; the sim keeps drawing it,
     the report asks Lewis).
Everything else is real. The client only changes planned / under_construction segments.
"""
import argparse
import datetime
import gzip
import json
import math
import os
import re
import sys
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C  # noqa: E402

SOURCES = C.env_path("COUNTY_SIM_SOURCES", os.path.join(C.DATA, "sources"))
AERIAL = os.path.join(C.DATA, "aerial-cache", "raw")
OVERRIDES = os.path.join(os.path.dirname(os.path.abspath(__file__)), "planned_roads_overrides.json")
OUT = os.path.join(C.DATA, "planned-roads.json")

STEP_M = 5.0             # sample spacing along a segment
OSM_NEAR_M = 15.0        # an OSM way this close to a sample covers it
OSM_REAL_SHARE = 0.5     # car-road share at or above this = OSM confirms the street
ADDR_NEAR_M = 80.0       # address points this close (and with the street's name) belong to the segment
BLD_NEAR_M = 40.0
BLD_MAX = 2              # a couple of sheds/barns along a paper street do not make it real
IMG_Z = 17
IMG_PAVED_REAL = 0.6
IMG_SOIL_UC = 0.35
PLAT_RECENT_DAYS = 3 * 365
JUNCTION_M = 4.0         # an end within this of a real road's line = meets a real road (barricade there)
MIN_LEN_M = 60.0         # shorter segments (median crossovers "XOVER", ramp stubs) are never flagged automatically

OSM_CAR = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street",
           "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link"}
OSM_LANE = {"service", "track"}
OSM_FOOT = {"footway", "path", "cycleway", "bridleway", "steps", "pedestrian"}
OSM_BUILD = {"construction", "proposed"}

STATUSES = ("real", "planned", "under_construction")
SUFFIX = {"(under construction)": "under_construction", "(planned street, not built)": "planned"}
LABEL = {"under_construction": "(under construction)", "planned": "(planned street, not built)"}

# NAD street-type words -> E911 abbreviations (only the ones used in the county)
TYPE_ABBR = {"ROAD": "RD", "LANE": "LN", "DRIVE": "DR", "STREET": "ST", "AVENUE": "AVE", "COURT": "CT", "TERRACE": "TER",
             "PLACE": "PL", "CIRCLE": "CIR", "WAY": "WAY", "TRAIL": "TRL", "BOULEVARD": "BLVD", "HIGHWAY": "HWY",
             "PIKE": "PIKE", "RIDGE": "RDG", "RUN": "RUN", "LOOP": "LOOP", "PATH": "PATH", "ROW": "ROW", "PARKWAY": "PKWY",
             "HOLLOW": "HOLW", "SQUARE": "SQ", "CROSSING": "XING", "VIEW": "VW", "POINT": "PT", "ALLEY": "ALY",
             "COVE": "CV", "PLAZA": "PLZ", "GLEN": "GLN", "HILL": "HL", "HEIGHTS": "HTS", "MOUNTAIN": "MTN", "BEND": "BND",
             "SPUR": "SPUR", "LANDING": "LNDG", "ESTATES": "ESTS", "MEADOWS": "MDWS", "CREEK": "CRK", "TURNPIKE": "TPKE"}
DIR_ABBR = {"NORTH": "N", "SOUTH": "S", "EAST": "E", "WEST": "W", "N": "N", "S": "S", "E": "E", "W": "W"}


def norm_street(s):
    """Upper case, single spaces, punctuation dropped: the key both address sources are matched on."""
    return re.sub(r"\s+", " ", re.sub(r"[^A-Z0-9 ]", " ", (s or "").upper())).strip()


def nad_street(rec):
    parts = []
    if rec.get("St_PreDir"):
        parts.append(DIR_ABBR.get(rec["St_PreDir"].upper(), rec["St_PreDir"]))
    parts.append(rec.get("St_Name") or "")
    if rec.get("St_PosTyp"):
        t = rec["St_PosTyp"].upper()
        parts.append(TYPE_ABBR.get(t, t))
    if rec.get("St_PosDir"):
        parts.append(DIR_ABBR.get(rec["St_PosDir"].upper(), rec["St_PosDir"]))
    return norm_street(" ".join(parts))


def vgin_street(fulladdr):
    """'1897 ISLAND FORD RD' -> 'ISLAND FORD RD' (house number and unit dropped)."""
    s = norm_street(fulladdr)
    s = re.sub(r"^\d+[A-Z]?\s+(\d+/\d+\s+)?", "", s)
    s = re.sub(r"\s+(APT|UNIT|STE|LOT|TRLR|#)\s*\S*$", "", s)
    return s


def lines_of(geom):
    if geom["type"] == "LineString":
        return [geom["coordinates"]]
    if geom["type"] == "MultiLineString":
        return geom["coordinates"]
    return []


def to_m(coords):
    return [C.enu(c[1], c[0]) for c in coords]


def samples_along(pts, step=STEP_M):
    out = [tuple(pts[0])]
    for (ax, ay), (bx, by) in zip(pts, pts[1:]):
        L = math.hypot(bx - ax, by - ay)
        n = max(1, int(math.ceil(L / step)))
        for s in range(1, n + 1):
            out.append((ax + (bx - ax) * s / n, ay + (by - ay) * s / n))
    return out


def length_m(pts):
    return sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(pts, pts[1:]))


# ---------------------------------------------------------------- imagery

class Imagery:
    """Nearest-pixel RGB from cached VBMP tiles (never fetches: a missing tile = no imagery evidence)."""

    def __init__(self, root=AERIAL, z=IMG_Z):
        self.root, self.z, self.cache = root, z, {}

    def tile(self, x, y):
        k = (x, y)
        if k not in self.cache:
            p = os.path.join(self.root, str(self.z), str(x), f"{y}.img")
            arr = None
            if os.path.exists(p):
                try:
                    from PIL import Image
                    import numpy as np
                    arr = np.asarray(Image.open(p).convert("RGB"), dtype="float32")
                except Exception:
                    arr = None
            if len(self.cache) > 4096:
                self.cache.clear()
            self.cache[k] = arr
        return self.cache[k]

    def rgb(self, e, n, r=1):
        """Mean RGB of the (2r+1)^2 pixels around local metres (e, n), or None."""
        lat, lng = C.from_enu(e, n)
        fx, fy = C.latlng_to_tilef(lat, lng, self.z)
        x, y = int(fx), int(fy)
        a = self.tile(x, y)
        if a is None:
            return None
        px, py = int((fx - x) * 256), int((fy - y) * 256)
        x0, x1, y0, y1 = max(0, px - r), min(256, px + r + 1), max(0, py - r), min(256, py + r + 1)
        m = a[y0:y1, x0:x1].reshape(-1, 3).mean(axis=0)
        return float(m[0]), float(m[1]), float(m[2])


def pixel_class(rgb):
    """'paved' (grey: chroma < 22, brightness 60-215), 'soil' (graded red-orange Virginia clay: brightness >= 120,
    R - G >= 30, R - B >= 60), else 'other' (grass, trees, shadow, water).
    Calibrated on the county's leaf-off VBMP tiles: paved streets have median chroma 7-19 and R - G <= 13; dormant
    winter fields (the field behind the library, Passage Valley Ln) are tan (chroma 33-51, R - G 13-23), so a plain
    warm cast is NOT soil and the soil rule stays strict."""
    r, g, b = rgb
    mx, mn = max(rgb), min(rgb)
    br = (r + g + b) / 3
    if mx - mn < 22 and 60 <= br <= 215:
        return "paved"
    if br >= 120 and r - g >= 30 and r - b >= 60:
        return "soil"
    return "other"


SIDE_M = 12.0    # roadside offset for the corridor contrast


def imagery_evidence(img, samples):
    """Shares of paved / soil / other samples on the centreline, plus 'corridor': median brightness of the centreline
    minus the mean of both sides SIDE_M away (a road, lane or cleared strip reads brighter than its sides; a line drawn
    across a forest or a field reads about 0)."""
    counts = {"paved": 0, "soil": 0, "other": 0}
    seen = 0
    diffs = []
    for i, (e, n) in enumerate(samples):
        c = img.rgb(e, n)
        if c is None:
            continue
        seen += 1
        counts[pixel_class(c)] += 1
        a, b = samples[max(0, i - 1)], samples[min(len(samples) - 1, i + 1)]
        tx, ty = b[0] - a[0], b[1] - a[1]
        L = math.hypot(tx, ty) or 1.0
        nx, ny = -ty / L, tx / L
        sides = [img.rgb(e + nx * o, n + ny * o) for o in (SIDE_M, -SIDE_M)]
        if all(sides):
            diffs.append(sum(c) / 3 - sum(sum(s) / 3 for s in sides) / 2)
    if not seen:
        return None
    diffs.sort()
    return {"z": img.z, "samples": seen, "paved": round(counts["paved"] / seen, 2), "soil": round(counts["soil"] / seen, 2),
            "other": round(counts["other"] / seen, 2),
            "corridor": round(diffs[len(diffs) // 2], 1) if diffs else None}


# ---------------------------------------------------------------- inputs

def _gz(path):
    with gzip.open(path, "rt") as fh:
        return json.load(fh)


def load_inputs():
    from shapely.geometry import LineString, Point, shape
    roads = C.load_geojson("county-roads")["features"]
    osm = []
    p = os.path.join(SOURCES, "osm-roads", "norm.geojson.gz")
    if os.path.exists(p):
        for f in _gz(p)["features"]:
            hw = f["properties"].get("highway")
            kind = ("build" if hw in OSM_BUILD or f["properties"].get("construction") or f["properties"].get("proposed")
                    else "car" if hw in OSM_CAR else "lane" if hw in OSM_LANE else "foot" if hw in OSM_FOOT else None)
            if not kind:
                continue
            for line in lines_of(f["geometry"]):
                m = to_m(line)
                if len(m) >= 2:
                    osm.append((LineString(m), kind, f["properties"].get("osm")))
    addr = []     # (street key, e, n, source)
    p = os.path.join(SOURCES, "nad", "nad-warren-va.json.gz")
    if os.path.exists(p):
        for r in _gz(p)["records"]:
            if r.get("Latitude") is not None:
                addr.append((nad_street(r),) + C.enu(r["Latitude"], r["Longitude"]) + ("nad",))
    try:
        for f in C.load_geojson("addresses")["features"]:
            c = f["geometry"]["coordinates"]
            addr.append((vgin_street(f["properties"].get("FULLADDR")),) + C.enu(c[1], c[0]) + ("vgin",))
    except FileNotFoundError:
        pass
    bld = []
    p = os.path.join(SOURCES, "overture", "norm.geojson.gz")
    if os.path.exists(p):
        for f in _gz(p)["features"]:
            if f["properties"].get("layer", "building") != "building":
                continue
            ring = f["geometry"]["coordinates"][0] if f["geometry"]["type"] == "Polygon" else f["geometry"]["coordinates"][0][0]
            lng = sum(c[0] for c in ring) / len(ring)
            lat = sum(c[1] for c in ring) / len(ring)
            bld.append(Point(C.enu(lat, lng)))
    parcels = []
    try:
        with open(os.path.join(C.SRC, "county", "raw", "manifest.json")) as fh:
            man = json.load(fh)
        fetched = man["sources"]["parcels"]["fetched"][:10]
        ref = datetime.date.fromisoformat(fetched)
        for f in C.load_geojson("parcels")["features"]:
            pd = f["properties"].get("pldate")
            if not pd:
                continue
            d = datetime.date(1970, 1, 1) + datetime.timedelta(milliseconds=pd)
            if (ref - d).days <= PLAT_RECENT_DAYS and d <= ref + datetime.timedelta(days=1):
                try:
                    g = shape(f["geometry"])
                    from shapely.ops import transform
                    parcels.append((transform(lambda x, y, z=None: C.enu(y, x), g).buffer(0), d.isoformat(),
                                    f["properties"].get("subdivision")))
                except Exception:
                    continue
    except (FileNotFoundError, KeyError):
        pass
    return roads, osm, addr, bld, parcels


def load_overrides(path=OVERRIDES):
    if not os.path.exists(path):
        return []
    with open(path) as fh:
        return json.load(fh)["overrides"]


def override_for(street, mid_latlng, overrides):
    for o in overrides:
        if norm_street(o["street"]) != street:
            continue
        bb = o.get("bbox")     # [west, south, east, north]
        if bb and not (bb[0] <= mid_latlng[1] <= bb[2] and bb[1] <= mid_latlng[0] <= bb[3]):
            continue
        return o
    return None


# ---------------------------------------------------------------- classify

GATE_REASONS = ("street has addresses", "OSM maps a road along it", "buildings along it",
                "short connector (crossover, ramp stub)")     # real without needing a second look


def decide(ev, override=None):
    """Status + reason from one segment's evidence (pure; unit tested)."""
    if override:
        return override["status"], "manual override: " + override.get("by", "owner report")
    addrs = ev["addresses"]["street_nad"] + ev["addresses"]["street_vgin"]
    osm = ev["osm"]
    if ev.get("length_m", MIN_LEN_M) < MIN_LEN_M:
        return "real", "short connector (crossover, ramp stub)"
    if addrs > 0:
        return "real", "street has addresses"
    if osm["car"] >= OSM_REAL_SHARE:
        return "real", "OSM maps a road along it"
    if ev["buildings"] > BLD_MAX:
        return "real", "buildings along it"
    if osm["build"] >= 0.3:
        return "under_construction", "OSM tags it construction/proposed"
    img = ev.get("imagery")
    if img and img["paved"] >= IMG_PAVED_REAL:
        return "real", "aerial shows pavement"
    if osm["lane"] + osm["car"] < 0.3:
        if img and img["soil"] >= IMG_SOIL_UC:
            return "under_construction", "aerial shows bare graded soil"
        return "planned", "no addresses, no mapped road, no buildings, no pavement on the aerial"
    return "real", "check: only an OSM service/track way along it"


def classify(inputs=None, overrides=None, img=None, bbox=None):
    from shapely.geometry import LineString, Point
    from shapely.strtree import STRtree
    roads, osm, addr, bld, parcels = inputs or load_inputs()
    overrides = load_overrides() if overrides is None else overrides
    img = img or Imagery()
    osm_tree = STRtree([g for g, _, _ in osm])
    bld_tree = STRtree(bld) if bld else None
    par_tree = STRtree([p[0] for p in parcels]) if parcels else None
    addr_by_street = defaultdict(lambda: {"nad": [], "vgin": []})
    for st, e, n, src in addr:
        addr_by_street[st][src].append((e, n))
    segs = []
    for fi, f in enumerate(roads):
        p = f["properties"]
        street = norm_street(p.get("street"))
        for pi, line in enumerate(lines_of(f["geometry"])):
            m = to_m(line)
            if len(m) < 2:
                continue
            if bbox:
                lat, lng = line[len(line) // 2][1], line[len(line) // 2][0]
                if not (bbox[0] <= lng <= bbox[2] and bbox[1] <= lat <= bbox[3]):
                    continue
            g = LineString(m)
            smp = samples_along(m)
            cover = {"car": 0, "lane": 0, "foot": 0, "build": 0}
            ways = set()
            for e, n in smp:
                pt = Point(e, n)
                kinds = set()
                for i in osm_tree.query(pt.buffer(OSM_NEAR_M)):
                    og, kind, oid = osm[int(i)]
                    if og.distance(pt) <= OSM_NEAR_M:
                        kinds.add(kind)
                        ways.add(oid)
                for k in kinds:
                    cover[k] += 1
            ns = len(smp)
            a = addr_by_street.get(street, {"nad": [], "vgin": []})
            near = sum(1 for src in ("nad", "vgin") for e, n in a[src] if g.distance(Point(e, n)) <= ADDR_NEAR_M)
            nb = 0
            if bld_tree is not None:
                nb = sum(1 for i in bld_tree.query(g.buffer(BLD_NEAR_M)) if bld[int(i)].distance(g) <= BLD_NEAR_M)
            plats = []
            if par_tree is not None:
                for i in par_tree.query(g):
                    pg, d, sub = parcels[int(i)]
                    if pg.intersects(g.buffer(10)):
                        plats.append({"date": d, "subdivision": sub})
            mp = g.interpolate(0.5, normalized=True)
            mlat, mlng = C.from_enu(mp.x, mp.y)
            mid = (mlng, mlat)
            ev = {"length_m": round(length_m(m), 1),
                  "addresses": {"street_nad": len(a["nad"]), "street_vgin": len(a["vgin"]), "near_segment": near},
                  "osm": {k: round(v / ns, 2) for k, v in cover.items()},
                  "osm_ways": sorted(w for w in ways if w)[:12],
                  "buildings": nb,
                  "imagery": imagery_evidence(img, smp),
                  "recent_plats": sorted({(x["date"], x["subdivision"] or "") for x in plats})}
            ov = override_for(street, (mid[1], mid[0]), overrides)
            status, reason = decide(ev, ov)
            seg = {"id": f"{fi}.{pi}", "street": p.get("street"), "routenum": p.get("routenum"), "class": p.get("class"),
                   "length_m": round(length_m(m), 1), "mid": [round(mid[1], 6), round(mid[0], 6)],
                   "status": status, "reason": reason, "evidence": ev}
            if ov:
                seg["override"] = {k: ov[k] for k in ("by", "date", "quote", "note") if k in ov}
            segs.append(seg)
    mark_ends(segs, roads)
    return segs


def mark_ends(segs, roads):
    """For non-real segments, record each end: 'barricade' where it meets a real road, else 'cones' (dead end or the
    end of another closed segment). Ends are local metres [e, n, heading_rad_into_segment, kind]."""
    from shapely.geometry import LineString, Point
    from shapely.strtree import STRtree
    real = []
    closed_ids = {s["id"] for s in segs if s["status"] != "real"}
    for fi, f in enumerate(roads):
        for pi, line in enumerate(lines_of(f["geometry"])):
            if f"{fi}.{pi}" in closed_ids or len(line) < 2:
                continue
            real.append(LineString(to_m(line)))
    tree = STRtree(real)
    by_id = {}
    for fi, f in enumerate(roads):
        for pi, line in enumerate(lines_of(f["geometry"])):
            by_id[f"{fi}.{pi}"] = to_m(line)
    for s in segs:
        if s["status"] == "real":
            continue
        m = by_id[s["id"]]
        ends = []
        for a, b in ((m[0], m[1]), (m[-1], m[-2])):
            pt = Point(a)
            meets = any(real[int(i)].distance(pt) <= JUNCTION_M for i in tree.query(pt.buffer(JUNCTION_M)))
            ends.append([round(a[0], 1), round(a[1], 1), round(math.atan2(b[0] - a[0], b[1] - a[1]), 3),
                         "barricade" if meets else "cones"])
        s["ends"] = ends


def status_index(segs):
    """{segment id: status} for the non-real segments (what build_vectors / road_graph consult)."""
    return {s["id"]: s["status"] for s in segs if s["status"] != "real"}


def load_result(path=OUT):
    """The last classifier output, or None when it has not been run (then every road stays real)."""
    if not os.path.exists(path):
        return None
    with open(path) as fh:
        return json.load(fh)


def label(name, status):
    return f"{name} {LABEL[status]}" if status in LABEL and name else name


ST_CODE = {"under_construction": "uc", "planned": "pl"}


def closed_attrs(status):
    """Road attributes for a closed segment in the vec tiles: st (uc / pl) and an unpaved surface, nothing else (no
    speed limit, lanes or one-way: nobody drives it yet)."""
    return {"st": ST_CODE[status], "sf": "u"}


def closed_index(result, roads):
    """{(feature index, part index): segment} for the non-real segments of a classifier result, keeping only those
    whose street and length still match the current road file (a re-fetched E911 file with a different order makes the
    stale ids miss instead of closing the wrong street)."""
    out = {}
    if not result:
        return out
    for s in result.get("flagged", []):
        if s["status"] == "real":
            continue
        fi, pi = (int(v) for v in s["id"].split("."))
        if fi >= len(roads):
            continue
        f = roads[fi]
        parts = lines_of(f["geometry"])
        if pi >= len(parts) or norm_street(f["properties"].get("street")) != norm_street(s["street"]):
            continue
        if abs(length_m(to_m(parts[pi])) - s["length_m"]) > 1.0:
            continue
        out[(fi, pi)] = s
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--report", action="store_true")
    ap.add_argument("--out", default=OUT)
    a = ap.parse_args()
    segs = classify()
    flagged = [s for s in segs if s["status"] != "real" or s["reason"] not in GATE_REASONS]
    doc = {"format": "county-sim/planned-roads@1", "rules": {k: v for k, v in globals().items()
                                                            if k.isupper() and isinstance(v, (int, float))},
           "counts": {st: sum(1 for s in segs if s["status"] == st) for st in STATUSES},
           "check": sum(1 for s in segs if s["reason"].startswith("check")),
           "segments": len(segs), "flagged": flagged}
    C.write_json(a.out, doc)
    print("planned-roads", doc["counts"], "check", doc["check"], "of", len(segs), "->", a.out)
    if a.report:
        for s in sorted(flagged, key=lambda s: (s["status"], s["street"] or "")):
            ev = s["evidence"]
            print(f"{s['status']:18} {s['street']:24} {s['length_m']:7.0f} m  {s['reason']}  osm={ev['osm']} "
                  f"bld={ev['buildings']} img={ev['imagery']} plats={ev['recent_plats']} mid={s['mid']}")


if __name__ == "__main__":
    main()
