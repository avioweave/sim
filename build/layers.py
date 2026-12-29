"""Vector, building and tree PTiles plus vehicle routes, all from public data.

  vec  z14  /t/v1/vec/14/{x}/{y}.json    roads, rail, water polygons, named rivers, labelled points, closures (cl)
                                         of paper streets (build/planned_roads.py)
  bld  z15  /t/v1/bld/15/{x}/{y}.json    building footprints with base elevation and height (lidar or estimate)
  tree z15  /t/v1/tree/15/{x}/{y}.bin    tree instances (8-byte records, capped per tile)
  routes    data/routes/*.json           stitched rail line, river centrelines with water width, tour paths, runway

Coordinates in tiles are local metres (E, N) from REF rounded to 0.1 m (see common.py).
"""
import gzip
import heapq
import json
import math
import os
import re
import sys
import time
from collections import defaultdict

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C  # noqa: E402

VEC_Z = 14
BLD_Z = 15
TREE_Z = 15
TREE_CAP = 3000
OSM_EXTRA = os.path.join(C.DATA, "raw", "overpass-aeroway-place.json")
NOTABLE = os.path.expanduser(os.environ.get("COUNTY_SIM_NOTABLE", os.path.join(C.SRC, "notable_places.geojson")))


def to_m(coords):
    return [C.enu(lat, lng) for lng, lat, *_ in coords]


def r1(v):
    return round(v, 1)


def flat(coords):
    out = []
    for e, n in coords:
        out += [r1(e), r1(n)]
    return out


# ---------------------------------------------------------------- geometry helpers

def lines_of(geom):
    t = geom["type"]
    if t == "LineString":
        return [geom["coordinates"]]
    if t == "MultiLineString":
        return geom["coordinates"]
    return []


def polys_of(geom):
    t = geom["type"]
    if t == "Polygon":
        return [geom["coordinates"]]
    if t == "MultiPolygon":
        return geom["coordinates"]
    return []


class TileBins:
    """Assign shapely geometries (in metres) to tiles of zoom z by bounding box."""

    def __init__(self, z):
        self.z = z
        self.items = defaultdict(list)

    def tiles_for_bounds(self, minx, miny, maxx, maxy):
        la0, lo0 = C.from_enu(minx, miny)
        la1, lo1 = C.from_enu(maxx, maxy)
        return C.tiles_in_bbox(self.z, lo0, la0, lo1, la1)

    def add(self, geom, payload):
        for key in self.tiles_for_bounds(*geom.bounds):
            self.items[key].append((geom, payload))


def tile_box_m(z, x, y, pad=0.0):
    from shapely.geometry import box
    e0, n0, e1, n1 = C.local_box(z, x, y)
    return box(e0 - pad, n0 - pad, e1 + pad, n1 + pad)


def clip_lines(geom, tb, tol):
    g = geom.intersection(tb)
    if g.is_empty:
        return []
    if tol:
        g = g.simplify(tol, preserve_topology=False)
    parts = [g] if g.geom_type == "LineString" else [p for p in getattr(g, "geoms", []) if p.geom_type == "LineString"]
    return [list(p.coords) for p in parts if len(p.coords) >= 2]


def clip_polys(geom, tb, tol):
    g = geom.intersection(tb)
    if g.is_empty:
        return []
    if tol:
        g = g.simplify(tol, preserve_topology=True)
    parts = [g] if g.geom_type == "Polygon" else [p for p in getattr(g, "geoms", []) if p.geom_type == "Polygon"]
    out = []
    for p in parts:
        if p.area < 4:
            continue
        rings = [flat(list(p.exterior.coords)[:-1])] + [flat(list(i.coords)[:-1]) for i in p.interiors]
        out.append(rings)
    return out


# ---------------------------------------------------------------- labelled points

def load_points():
    pts = []
    if os.path.exists(OSM_EXTRA):
        d = json.load(open(OSM_EXTRA))
        for el in d["elements"]:
            t = el.get("tags", {})
            if el["type"] == "node" and t.get("place") and t.get("name"):
                pts.append(("place:" + t["place"], t["name"], el["lat"], el["lon"], f"OSM node/{el['id']}"))
    osm = C.load_geojson("osm")
    for f in osm["features"]:
        p, g = f["properties"], f["geometry"]
        if g["type"] != "Point":
            continue
        lng, lat = g["coordinates"][:2]
        if p.get("natural") == "peak" and p.get("name"):
            pts.append(("peak", p["name"] + (f" ({int(float(p['ele']) * 3.28084):,} ft)" if p.get("ele") else ""), lat, lng, f"OSM {p.get('osm_id')}"))
        elif p.get("tourism") == "viewpoint" and p.get("name"):
            pts.append(("viewpoint", p["name"], lat, lng, f"OSM {p.get('osm_id')}"))
    if os.path.exists(NOTABLE):
        for f in json.load(open(NOTABLE))["features"]:
            p, g = f["properties"], f["geometry"]
            if g["type"] == "Point" and p.get("name"):
                pts.append(("poi", p["name"], g["coordinates"][1], g["coordinates"][0], f"OSM {f.get('id')} (notable places list)"))
    for f in C.load_geojson("boat-landings")["features"]:
        lng, lat = f["geometry"]["coordinates"][:2]
        pts.append(("landing", "Public boat landing", lat, lng, "county boat landings"))
    for f in C.load_geojson("trailheads")["features"]:
        lng, lat = f["geometry"]["coordinates"][:2]
        pts.append(("trailhead", f["properties"].get("name") or "Trailhead", lat, lng, "county trailheads"))
    for f in C.load_geojson("nbi-bridges")["features"]:
        p = f["properties"]
        lng, lat = f["geometry"]["coordinates"][:2]
        name = f"Bridge: {(p.get('facility_c') or '').strip().title()} over {(p.get('features_d') or '').strip().title()}"
        if p.get("year_built"):
            name += f" (built {p['year_built']})"
        pts.append(("bridge", name, lat, lng, f"NBI {p.get('structure_number') or p.get('structure') or ''}".strip()))
    return pts


# ---------------------------------------------------------------- label clean-up (casing, duplicates)

LABEL_DEDUPE_M = 3000.0
GNIS_MATCH_M = 500.0      # a label within this of a same-name GNIS feature IS that feature (see distinct_features)
DEDUPE_KINDS = ("place:", "poi", "peak", "viewpoint")      # generic names (boat landings, bridges, trailheads) excluded
_ELEV = re.compile(r"\s*\([\d,]+ ft\)$")


def label_norm(name):
    return re.sub(r"[^a-z0-9]+", " ", _ELEV.sub("", name).lower()).strip()


def fix_case(name):
    """'CHester Gap' -> 'Chester Gap': a word with two leading capitals then lower case is a typo (not an acronym)."""
    return " ".join(w[0] + w[1:].lower() if re.match(r"^[A-Z]{2}[a-z]{2,}$", w) else w for w in name.split(" "))


def gnis_points():
    out = []
    root = C.env_path("COUNTY_SIM_SOURCES", os.path.join(C.DATA, "sources"))
    for sub in ("usgs-gnis", "usgs-gnis-full"):
        p = os.path.join(root, sub, "norm.geojson.gz")
        if not os.path.exists(p):
            continue
        with gzip.open(p, "rt") as fh:
            for f in json.load(fh)["features"]:
                pr, g = f["properties"], f.get("geometry")
                c = g and g.get("coordinates")
                while isinstance(c, list) and c and isinstance(c[0], list):
                    c = c[0]
                if pr.get("name") and c:
                    out.append((pr["name"], c[1], c[0], f"GNIS {pr.get('gnis_id') or pr.get('feature_id')}", pr.get("class") or ""))
    return out


def gnis_match(p, cands):
    """GNIS ID of the nearest same-name GNIS feature within GNIS_MATCH_M of label p, or None."""
    e, n = C.enu(p[2], p[3])
    best = None
    for g in cands:
        d = math.hypot(*(a - b for a, b in zip(C.enu(g[1], g[2]), (e, n))))
        if d < GNIS_MATCH_M and (best is None or d < best[0]):
            best = (d, g[3])
    return best and best[1]


def distinct_features(a, b, cands):
    """Two same-name labels that each sit on a DIFFERENT GNIS feature (e.g. Chester Gap the village, GNIS 1492755,
    and Chester Gap the mountain gap, GNIS 1464799, 1.2 km apart) are two real places, not a duplicate."""
    ga, gb = gnis_match(a, cands), gnis_match(b, cands)
    return bool(ga and gb and ga != gb)


def clean_labels(pts, gnis):
    """Fix obvious casing typos and merge same-name labels within LABEL_DEDUPE_M, keeping the GNIS position when
    GNIS has that name nearby (populated places preferred for place labels). Returns (points, corrections)."""
    corrections = []
    fixed = []
    for kind, name, lat, lng, src in pts:
        good = fix_case(name)
        if good != name:
            corrections.append({"type": "casing", "source": src, "was": name, "now": good, "lat": round(lat, 6), "lng": round(lng, 6)})
        fixed.append([kind, good, lat, lng, src])
    rank = lambda k: 0 if k.startswith("place:") else 1 if k == "peak" else 2 if k == "poi" else 3  # noqa: E731
    groups = defaultdict(list)
    for i, p in enumerate(fixed):
        if p[0].startswith(DEDUPE_KINDS):
            groups[label_norm(p[1])].append(i)
    gby = defaultdict(list)
    for g in gnis:
        gby[label_norm(g[0])].append(g)
    drop = set()
    for key, idxs in groups.items():
        idxs = sorted(idxs, key=lambda i: rank(fixed[i][0]))
        for i in idxs:
            if i in drop:
                continue
            ei, ni = C.enu(fixed[i][2], fixed[i][3])
            near = [j for j in idxs if j != i and j not in drop and math.hypot(*(a - b for a, b in zip(C.enu(fixed[j][2], fixed[j][3]), (ei, ni)))) < LABEL_DEDUPE_M]
            near = [j for j in near if not distinct_features(fixed[i], fixed[j], gby.get(key, []))]
            if not near:
                continue
            members = [i] + near
            cands = [g for g in gby.get(key, []) if math.hypot(*(a - b for a, b in zip(C.enu(g[1], g[2]), (ei, ni)))) < LABEL_DEDUPE_M]
            if cands:
                want_pop = fixed[i][0].startswith("place:")
                cands.sort(key=lambda g: (0 if (g[4] == "Populated Place") == want_pop else 1,
                                          math.hypot(*(a - b for a, b in zip(C.enu(g[1], g[2]), (ei, ni))))))
                g = cands[0]
                fixed[i][2], fixed[i][3] = g[1], g[2]
                kept = g[3]
            else:
                kept = fixed[i][4]
            for j in near:
                drop.add(j)
            corrections.append({"type": "duplicate", "name": fixed[i][1], "kept": f"{fixed[i][4]} label at {kept} position",
                                "dropped": [{"source": fixed[j][4], "kind": fixed[j][0], "name": fixed[j][1]} for j in near],
                                "members": len(members)})
    return [tuple(p) for k, p in enumerate(fixed) if k not in drop], corrections


# ---------------------------------------------------------------- vectors

def road_width(speed, cls):
    if speed and speed >= 55:
        return 11.0
    if speed and speed >= 45:
        return 9.0
    if speed and speed >= 35:
        return 8.0
    return 6.0


def build_vectors(out_root):
    from shapely.geometry import LineString, Point, Polygon
    import roadattrs
    import planned_roads
    from objects import allowed
    t0 = time.time()
    bins = TileBins(VEC_Z)
    conf = roadattrs.Conflator()
    attr_counts = defaultdict(int)
    road_feats = C.load_geojson("county-roads")["features"]
    closed = planned_roads.closed_index(planned_roads.load_result(), road_feats)   # paper streets (planned_roads.py)
    closures = defaultdict(list)
    for fi, f in enumerate(road_feats):
        p = f["properties"]
        name = (p.get("street") or "").strip().title()
        if p.get("routenum"):
            name = f"{name} (Rt {p['routenum']})" if name else f"Route {p['routenum']}"
        for pi, line in enumerate(lines_of(f["geometry"])):
            m = to_m(line)
            seg = closed.get((fi, pi))
            if seg and len(m) >= 2:
                # not built yet: a graded strip with barricades/barrels at its ends, labelled, no paint, no limits
                attr_counts["closed:" + seg["status"]] += 1
                bins.add(LineString(m), ("road", planned_roads.label(name, seg["status"]), int(p.get("class") or 0),
                                         int(p.get("speed") or 25), planned_roads.closed_attrs(seg["status"])))
                for e, n, hd, kind in seg.get("ends", []):
                    closures[C.latlng_to_tile(*C.from_enu(e, n), VEC_Z)].append(
                        [r1(e), r1(n), round(hd, 3), kind, planned_roads.ST_CODE[seg["status"]]])
                continue
            if len(m) >= 2:
                # county E911 speed is a Warren County GIS attribute (terms silent): only used when allowed
                attrs = roadattrs.attributes(conf.match(m), p.get("speed") if allowed("county-e911-speed") else None)
                attr_counts["roads"] += 1
                for k in attrs:
                    attr_counts[k] += 1
                if attrs.get("ms"):
                    attr_counts["ms:" + attrs["ms"]] += 1
                bins.add(LineString(m), ("road", name, int(p.get("class") or 0), int(p.get("speed") or 25), attrs))
    for f in C.load_geojson("railroad")["features"]:
        for line in lines_of(f["geometry"]):
            bins.add(LineString(to_m(line)), ("rail",))
    for name in ("nhd-areas", "nhd-waterbodies"):
        for f in C.load_geojson(name)["features"]:
            for poly in polys_of(f["geometry"]):
                try:
                    pg = Polygon(to_m(poly[0]), [to_m(r) for r in poly[1:]]).buffer(0)
                except Exception:
                    continue
                if not pg.is_empty:
                    bins.add(pg, ("water",))
    for f in C.load_geojson("nhd-flowlines")["features"]:
        n = f["properties"].get("gnis_name")
        if n and ("River" in n or "Creek" in n or "Run" in n):
            for line in lines_of(f["geometry"]):
                bins.add(LineString(to_m(line)), ("river", n))
    pts, corrections = clean_labels(load_points(), gnis_points())
    C.write_json(os.path.join(C.DATA, "label-corrections.json"), {"corrections": corrections})
    print("labels", {"casing": sum(1 for c in corrections if c["type"] == "casing"),
                     "duplicates_merged": sum(len(c["dropped"]) for c in corrections if c["type"] == "duplicate")})
    pt_bins = defaultdict(list)
    for kind, name, lat, lng, _src in pts:
        x, y = C.latlng_to_tile(lat, lng, VEC_Z)
        e, n = C.enu(lat, lng)
        pt_bins[(x, y)].append([kind, name, r1(e), r1(n)])
    keys = set(bins.items) | set(pt_bins) | set(closures)
    nbytes = 0
    written = 0
    for (x, y) in keys:
        tb = tile_box_m(VEC_Z, x, y, pad=2.0)
        doc = {"z": VEC_Z, "x": x, "y": y, "roads": [], "rail": [], "water": [], "rivers": [], "pts": pt_bins.get((x, y), [])}
        if closures.get((x, y)):
            doc["cl"] = closures[(x, y)]     # [e, n, heading into the closed street, barricade|cones, uc|pl]
        for geom, pl in bins.items.get((x, y), []):
            if pl[0] == "road":
                for c in clip_lines(geom, tb, 0.8):
                    # clipping keeps the line's digitized direction, so the one-way sign (ow) stays valid
                    a = pl[4]
                    if a.get("ow") and geom.project(Point(c[0])) > geom.project(Point(c[-1])):
                        a = dict(a, ow=-a["ow"])
                    doc["roads"].append([pl[1], pl[2], pl[3], flat(c), a])
            elif pl[0] == "rail":
                for c in clip_lines(geom, tb, 0.8):
                    doc["rail"].append(flat(c))
            elif pl[0] == "river":
                for c in clip_lines(geom, tb, 2.0):
                    doc["rivers"].append([pl[1], flat(c)])
            elif pl[0] == "water":
                doc["water"] += clip_polys(geom, tb, 1.5)
        if not (doc["roads"] or doc["rail"] or doc["water"] or doc["rivers"] or doc["pts"]):
            continue
        b = json.dumps(doc, separators=(",", ":")).encode()
        C.write_bytes(os.path.join(out_root, str(VEC_Z), str(x), f"{y}.json"), b)
        nbytes += len(b)
        written += 1
    info = {"tiles": written, "bytes": nbytes, "points": len(pts), "road_attributes": dict(attr_counts),
            "seconds": round(time.time() - t0, 1)}
    print("vec", info)
    return info


# ---------------------------------------------------------------- buildings

def estimate_height(area):
    if area < 60:
        return 3.5
    if area < 250:
        return 6.5
    if area < 1000:
        return 8.0
    return 9.5


def overture_heights():
    """Overture building footprints that carry a height (2.5..80 m), in local metres, with an STRtree."""
    from shapely import STRtree
    from shapely.geometry import Polygon
    p = os.path.join(C.env_path("COUNTY_SIM_SOURCES", os.path.join(C.DATA, "sources")), "overture", "norm.geojson.gz")
    if not os.path.exists(p):
        return None
    geoms, hs, srcs = [], [], []
    with gzip.open(p, "rt") as fh:
        for f in json.load(fh)["features"]:
            q = f["properties"]
            if q.get("layer") != "building" or not q.get("height") or q.get("is_underground"):
                continue
            h = float(q["height"])
            if not (2.5 <= h <= 80):
                continue
            for poly in polys_of(f["geometry"]):
                try:
                    g = Polygon(to_m(poly[0])).buffer(0)
                except Exception:
                    continue
                if g.is_empty or g.area < 8:
                    continue
                geoms.append(g)
                hs.append(h)
                srcs.append(2 if q.get("src") == "Microsoft ML Buildings" else 3)
    return {"tree": STRtree(geoms), "geoms": geoms, "h": hs, "src": srcs}


def build_buildings(out_root):
    from shapely.geometry import Polygon
    from shapely.prepared import prep
    from shapely import contains_xy
    t0 = time.time()
    S = C.Surface(use_1m=True)
    lid = np.load(os.path.join(C.SRC, "buildings3d", "lidar", "points-above-ground.npz"))
    # the cloud here is unclassified (class 1, already above ground); single-return points are hard surfaces (roofs),
    # vegetation gives multiple returns
    m = (lid["nret"] == 1) & (lid["h"] > 1.0)
    le, ln, lh = lid["e"][m].astype("float64"), lid["n"][m].astype("float64"), lid["h"][m].astype("float64")
    lext = (float(lid["e"].min()), float(lid["n"].min()), float(lid["e"].max()), float(lid["n"].max()))
    # grid-bin lidar points (10 m cells) for fast polygon queries
    cell = 10.0
    ci = np.floor((le - lext[0]) / cell).astype(np.int64)
    cj = np.floor((ln - lext[1]) / cell).astype(np.int64)
    ncols = int((lext[2] - lext[0]) / cell) + 2
    key = cj * ncols + ci
    order = np.argsort(key)
    key_sorted = key[order]
    bins = defaultdict(list)
    n_lidar = n_est = n_ov = 0
    ov = overture_heights()
    feats = C.load_geojson("buildings")["features"]
    for f in feats:
        for poly in polys_of(f["geometry"]):
            ring = to_m(poly[0])
            if len(ring) < 4:
                continue
            try:
                pg = Polygon(ring).buffer(0)
            except Exception:
                continue
            if pg.is_empty or pg.area < 8:
                continue
            if pg.geom_type != "Polygon":
                pg = max(pg.geoms, key=lambda g: g.area)
            pg = pg.simplify(0.3, preserve_topology=True)
            minx, miny, maxx, maxy = pg.bounds
            height, est = None, 1
            if minx >= lext[0] and maxx <= lext[2] and miny >= lext[1] and maxy <= lext[3]:
                i0, i1 = int((minx - lext[0]) / cell), int((maxx - lext[0]) / cell)
                j0, j1 = int((miny - lext[1]) / cell), int((maxy - lext[1]) / cell)
                idx = []
                for j in range(j0, j1 + 1):
                    a = np.searchsorted(key_sorted, j * ncols + i0)
                    b = np.searchsorted(key_sorted, j * ncols + i1, side="right")
                    idx.append(order[a:b])
                idx = np.concatenate(idx) if idx else np.array([], dtype=np.int64)
                if len(idx) >= 8:
                    inside = contains_xy(pg.buffer(-0.5) if pg.area > 30 else pg, le[idx], ln[idx])
                    hs = lh[idx][inside]
                    if len(hs) >= 8:
                        height, est = float(np.percentile(hs, 90)), 0
            if height is None and ov is not None:
                # Overture (Microsoft ML Buildings or OSM) height for the best-overlapping footprint, IoU > 0.5
                best = None
                for gi in ov["tree"].query(pg):
                    og = ov["geoms"][gi]
                    try:
                        inter = pg.intersection(og).area
                    except Exception:
                        continue
                    iou = inter / (pg.area + og.area - inter) if inter > 0 else 0
                    if iou > 0.5 and (best is None or iou > best[0]):
                        best = (iou, gi)
                if best:
                    height, est = ov["h"][best[1]], ov["src"][best[1]]
                    n_ov += 1
            if height is None:
                height = estimate_height(pg.area)
                n_est += 1
            elif est == 0:
                n_lidar += 1
            coords = list(pg.exterior.coords)[:-1]
            lat_lng = [C.from_enu(e, n) for e, n in coords]
            gh = S.sample([a for a, _ in lat_lng], [b for _, b in lat_lng])
            base = float(np.min(gh))
            cx, cy = pg.centroid.x, pg.centroid.y
            la, lo = C.from_enu(cx, cy)
            x, y = C.latlng_to_tile(la, lo, BLD_Z)
            bins[(x, y)].append([r1(base), r1(max(2.5, height)), est, flat(coords)])
    nbytes = 0
    for (x, y), items in bins.items():
        b = json.dumps({"z": BLD_Z, "x": x, "y": y, "b": items}, separators=(",", ":")).encode()
        C.write_bytes(os.path.join(out_root, str(BLD_Z), str(x), f"{y}.json"), b)
        nbytes += len(b)
    info = {"tiles": len(bins), "bytes": nbytes, "buildings": n_lidar + n_est + n_ov, "lidar_heights": n_lidar,
            "overture_heights": n_ov, "estimated_heights": n_est, "seconds": round(time.time() - t0, 1),
            "height_source_codes": {"0": "USGS lidar", "1": "area estimate", "2": "Overture: Microsoft ML Buildings",
                                    "3": "Overture: OpenStreetMap"}}
    print("bld", info)
    return info


# ---------------------------------------------------------------- trees

def build_trees(out_root):
    t0 = time.time()
    src = os.path.join(C.SRC, "county", "trees")
    idx = json.load(open(os.path.join(src, "index.json")))
    assert idx["tile_z"] == TREE_Z
    total_in = total_out = nbytes = 0
    for x, y, _n in idx["tiles"]:
        raw = open(os.path.join(src, str(TREE_Z), str(x), f"{y}.bin"), "rb").read()
        rec = np.frombuffer(raw, dtype=[("x", "<u2"), ("y", "<u2"), ("g", "<i2"), ("h", "u1"), ("r", "u1")])
        total_in += len(rec)
        if len(rec) > TREE_CAP:
            # deterministic even thinning; keep the larger crowns so the canopy still reads as full
            order = np.argsort(-rec["r"].astype(np.int32) * 1000 - (np.arange(len(rec)) * 7919 % 1000), kind="stable")
            rec = np.sort(rec[order[:TREE_CAP]], order=["y", "x"])
        b = rec.tobytes()
        C.write_bytes(os.path.join(out_root, str(TREE_Z), str(x), f"{y}.bin"), b)
        total_out += len(rec)
        nbytes += len(b)
    info = {"tiles": len(idx["tiles"]), "bytes": nbytes, "trees_source": total_in, "trees_kept": total_out,
            "cap_per_tile": TREE_CAP, "href_m": idx["href_m"], "seconds": round(time.time() - t0, 1)}
    print("tree", info)
    return info


# ---------------------------------------------------------------- path stitching

def stitch_graph(segments, snap=3.0):
    """segments: list of [(e, n), ...]. Returns (nodes, adjacency) with endpoints snapped to `snap` metres."""
    nodes = []
    grid = {}

    def node_of(p):
        k = (round(p[0] / snap), round(p[1] / snap))
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for i in grid.get((k[0] + dx, k[1] + dy), []):
                    q = nodes[i]
                    if (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 <= snap * snap:
                        return i
        nodes.append(p)
        grid.setdefault(k, []).append(len(nodes) - 1)
        return len(nodes) - 1

    adj = defaultdict(list)
    for seg in segments:
        if len(seg) < 2:
            continue
        a, b = node_of(seg[0]), node_of(seg[-1])
        if a == b:
            continue
        length = sum(math.dist(seg[i], seg[i + 1]) for i in range(len(seg) - 1))
        adj[a].append((b, length, seg))
        adj[b].append((a, length, seg[::-1]))
    return nodes, adj


def dijkstra(adj, src, weight=lambda length, seg: length):
    dist = {src: 0.0}
    prev = {}
    pq = [(0.0, src)]
    while pq:
        d, u = heapq.heappop(pq)
        if d > dist.get(u, 1e18):
            continue
        for v, length, seg in adj[u]:
            nd = d + weight(length, seg)
            if nd < dist.get(v, 1e18):
                dist[v] = nd
                prev[v] = (u, seg)
                heapq.heappush(pq, (nd, v))
    return dist, prev


def path_points(prev, src, dst):
    segs = []
    v = dst
    while v != src:
        u, seg = prev[v]
        segs.append(seg)
        v = u
    pts = []
    for seg in reversed(segs):
        pts.extend(seg if not pts else seg[1:])
    return pts


def longest_path(adj, nodes):
    """Longest shortest-path (graph diameter by double sweep) within the largest component."""
    if not adj:
        return []
    start = max(adj, key=lambda k: len(adj[k]))
    d1, _ = dijkstra(adj, start)
    a = max(d1, key=d1.get)
    d2, prev = dijkstra(adj, a)
    b = max(d2, key=d2.get)
    return path_points(prev, a, b)


def resample(pts, step):
    out = [pts[0]]
    acc = 0.0
    for i in range(1, len(pts)):
        p0, p1 = pts[i - 1], pts[i]
        seg = math.dist(p0, p1)
        if seg <= 0:
            continue
        t = step - acc
        while t <= seg:
            f = t / seg
            out.append((p0[0] + (p1[0] - p0[0]) * f, p0[1] + (p1[1] - p0[1]) * f))
            t += step
        acc = seg - (t - step)
    if math.dist(out[-1], pts[-1]) > 0.5:
        out.append(pts[-1])
    return out


def smooth(a, win):
    if len(a) < 3 or win <= 1:
        return np.asarray(a, dtype="float64")
    a = np.asarray(a, dtype="float64")
    k = np.ones(win) / win
    pad = win // 2
    ap = np.concatenate([np.full(pad, a[0]), a, np.full(win - 1 - pad, a[-1])])
    return np.convolve(ap, k, mode="valid")


def ground_profile(S, pts):
    ll = [C.from_enu(e, n) for e, n in pts]
    return S.sample([a for a, _ in ll], [b for _, b in ll])


def route_doc(name, title, pts, elev, extra=None):
    d = {"name": name, "title": title, "points": [[r1(e), r1(n), round(float(h), 2)] for (e, n), h in zip(pts, elev)],
         "length_m": round(sum(math.dist(pts[i], pts[i + 1]) for i in range(len(pts) - 1)), 1)}
    if extra:
        d.update(extra)
    return d


def clip_to_county(pts, buf_m=1500):
    """Keep the longest contiguous run of points inside the county polygon + buf_m (terrain coverage is county + 2 km)."""
    from shapely.geometry import Point
    from shapely.prepared import prep
    from shapely.ops import transform
    poly = prep(transform(lambda x, y: C.enu(y, x), C.county_polygon()).buffer(buf_m))
    best, cur = [], []
    for p in pts:
        if poly.contains(Point(p)):
            cur.append(p)
        else:
            if len(cur) > len(best):
                best = cur
            cur = []
    if len(cur) > len(best):
        best = cur
    return best


def build_rail(S):
    # OpenStreetMap railway=rail main lines (ways share nodes at junctions, so they stitch cleanly); the county
    # railroad centreline layer is fragmented (sidings, gaps) and is kept for the minimap only
    segs = []
    for f in C.load_geojson("osm")["features"]:
        p = f["properties"]
        if p.get("railway") == "rail" and p.get("service") not in ("siding", "yard", "spur", "crossover"):
            for line in lines_of(f["geometry"]):
                segs.append(to_m(line))
    pieces = [[s[i], s[i + 1]] for s in segs for i in range(len(s) - 1)]
    nodes, adj = stitch_graph(pieces, snap=1.0)
    pts = clip_to_county(longest_path(adj, nodes))
    pts = resample(pts, 10.0)
    g = ground_profile(S, pts)
    # rail grades are gentle: smooth the ground over ~400 m (cuts and fills)
    elev = smooth(g, 41)
    return route_doc("rail", "Norfolk Southern line through Front Royal (OpenStreetMap railway=rail)", pts, elev,
                     {"source": "OpenStreetMap railway=rail (Norfolk Southern), stitched", "segments_in": len(segs),
                      "graph_nodes": len(nodes)})


def stitch_flowlines(names):
    """Stitch NHD flowlines (digitized downstream) of the given GNIS names into one downstream path."""
    segs = []
    for f in C.load_geojson("nhd-flowlines")["features"]:
        if f["properties"].get("gnis_name") in names:
            for line in lines_of(f["geometry"]):
                segs.append(to_m(line))
    nodes, adj = stitch_graph(segs, snap=5.0)
    pts = longest_path(adj, nodes)
    return pts, len(segs)


def build_river(S, name, title, names, water_polys):
    from shapely.geometry import Point
    from shapely.prepared import prep
    pts, nseg = stitch_flowlines(names)
    pts = clip_to_county(pts)
    pts = resample(pts, 15.0)
    g = ground_profile(S, pts)
    # flowlines are digitized downstream; make sure the start is the upstream (higher) end
    if np.mean(g[:20]) < np.mean(g[-20:]):
        pts, g = pts[::-1], g[::-1]
    # water surface: smoothed, never rising downstream
    surf = smooth(g, 15)
    surf = np.minimum.accumulate(surf)
    wp = prep(water_polys)
    half = []
    boundary = water_polys.boundary
    for e, n in pts:
        p = Point(e, n)
        if wp.contains(p):
            half.append(float(min(80.0, max(8.0, p.distance(boundary)))))
        else:
            half.append(12.0)
    half = smooth(half, 5)
    doc = route_doc(name, title, pts, surf - 0.3, {"source": "USGS NHD flowlines (" + ", ".join(names) + ")",
                                                  "segments_in": nseg})
    doc["half_width"] = [round(float(h), 1) for h in half]
    return doc


def road_graph():
    import planned_roads
    segs, meta = [], []
    feats = C.load_geojson("county-roads")["features"]
    closed = planned_roads.closed_index(planned_roads.load_result(), feats)   # tours never route over paper streets
    for fi, f in enumerate(feats):
        p = f["properties"]
        for pi, line in enumerate(lines_of(f["geometry"])):
            m = to_m(line)
            if len(m) >= 2 and (fi, pi) not in closed:
                segs.append(m)
                meta.append((p.get("street") or "", int(p.get("speed") or 25)))
    # intersections share vertices (not only endpoints): make every vertex a node
    pieces = [[s[i], s[i + 1]] for s in segs for i in range(len(s) - 1)]
    nodes, adj = stitch_graph(pieces, snap=2.0)
    return nodes, adj


def nearest_node(nodes, e, n):
    return min(range(len(nodes)), key=lambda i: (nodes[i][0] - e) ** 2 + (nodes[i][1] - n) ** 2)


def road_route(nodes, adj, waypoints):
    pts = []
    for (la0, lo0), (la1, lo1) in zip(waypoints, waypoints[1:]):
        a = nearest_node(nodes, *C.enu(la0, lo0))
        b = nearest_node(nodes, *C.enu(la1, lo1))
        _d, prev = dijkstra(adj, a)
        seg = path_points(prev, a, b)
        pts.extend(seg if not pts else seg[1:])
    return pts


def build_runway():
    d = json.load(open(OSM_EXTRA))
    for el in d["elements"]:
        t = el.get("tags", {})
        if el["type"] == "way" and t.get("aeroway") == "runway" and t.get("ref") == "10/28":
            geo = el["geometry"]
            a, b = geo[0], geo[-1]
            ea, na = C.enu(a["lat"], a["lon"])
            eb, nb = C.enu(b["lat"], b["lon"])
            if ea > eb:    # make a the west end
                ea, na, eb, nb = eb, nb, ea, na
                a, b = b, a
            length = math.dist((ea, na), (eb, nb))
            # true heading from the west end toward the east end (compass degrees)
            hdg = (math.degrees(math.atan2(eb - ea, nb - na)) + 360) % 360
            return {"osm_way": el["id"], "ref": t.get("ref"), "surface": t.get("surface"), "west_end": [r1(ea), r1(na)],
                    "east_end": [r1(eb), r1(nb)], "length_m": round(length, 1), "heading_true_deg_west_to_east": round(hdg, 1),
                    "nodes": len(geo), "source": "OpenStreetMap way %d (aeroway=runway, ref 10/28)" % el["id"],
                    "airport": "Front Royal-Warren County Airport (FAA FRR, ICAO KFRR)"}
    return None


def build_routes(routes_dir):
    from shapely.geometry import Polygon
    from shapely.ops import unary_union
    t0 = time.time()
    S = C.Surface(use_1m=True)
    out = {}
    rail = build_rail(S)
    out["rail"] = rail
    polys = []
    for name in ("nhd-areas",):
        for f in C.load_geojson(name)["features"]:
            for poly in polys_of(f["geometry"]):
                try:
                    polys.append(Polygon(to_m(poly[0]), [to_m(r) for r in poly[1:]]).buffer(0))
                except Exception:
                    pass
    water = unary_union(polys)
    out["river-south-fork"] = build_river(S, "river-south-fork", "South Fork Shenandoah River to the main stem",
                                          ["South Fork Shenandoah River", "Shenandoah River"], water)
    out["river-north-fork"] = build_river(S, "river-north-fork", "North Fork Shenandoah River to the main stem",
                                          ["North Fork Shenandoah River", "Shenandoah River"], water)
    nodes, adj = road_graph()
    # car tour: West Main St into downtown and along East Main St
    # (waypoints are on the county road centrelines named W MAIN ST and E MAIN ST)
    car = road_route(nodes, adj, [(38.92250, -78.20450), (38.91808, -78.19354), (38.91727, -78.18664)])
    car = resample(car, 5.0)
    out["tour-car-downtown"] = route_doc("tour-car-downtown", "Downtown Front Royal by car (county road centrelines)", car,
                                         ground_profile(S, car))
    rw = build_runway()
    out["airport"] = rw
    landings = [C.enu(f["geometry"]["coordinates"][1], f["geometry"]["coordinates"][0])
                for f in C.load_geojson("boat-landings")["features"]]
    for k in ("river-south-fork", "river-north-fork"):
        pts = [(p[0], p[1]) for p in out[k]["points"]]
        best = None
        for le, ln in landings:
            i = min(range(len(pts)), key=lambda j: (pts[j][0] - le) ** 2 + (pts[j][1] - ln) ** 2)
            dd = math.dist(pts[i], (le, ln))
            if dd < 300 and (best is None or i < best[0]):
                best = (i, [r1(le), r1(ln)], round(dd, 1))
        out[k]["landing"] = {"index": best[0], "at": best[1], "distance_m": best[2]} if best else None
    os.makedirs(routes_dir, mode=0o700, exist_ok=True)
    index = {}
    for k, doc in out.items():
        if doc is None:
            continue
        C.write_json(os.path.join(routes_dir, k + ".json"), doc)
        index[k] = {"title": doc.get("title", doc.get("airport")), "length_m": doc.get("length_m"),
                    "points": len(doc.get("points", []))}
    C.write_json(os.path.join(routes_dir, "index.json"), index)
    print("routes", json.dumps(index), round(time.time() - t0, 1), "s")
    return index


if __name__ == "__main__":
    # "tree" (Chesapeake land cover, license not confirmed) is held: trees now come from build/trees.py (flora)
    what = sys.argv[1:] or ["vec", "bld", "routes"]
    if "routes" in what:
        build_routes(os.path.join(C.DATA, "routes"))
    if "vec" in what:
        build_vectors(os.path.join(C.TILES, "vec"))
    if "bld" in what:
        build_buildings(os.path.join(C.TILES, "bld"))
    if "tree" in what:
        build_trees(os.path.join(C.TILES, "tree"))
