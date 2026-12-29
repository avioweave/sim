#!/usr/bin/env python3
"""Gas-station canopies (web/js/gas.js), day and night.

Reads the cached OSM extract (sources/osm-3d/overpass-3d.json.gz, OpenStreetMap contributors, ODbL), the Overture
buildings / places (sources/overture, classifier signals only) and the bld tiles (tiles/<v>/bld) and writes
web/js/gasdata.js: one record per fuel station canopy, in local metres.

  record = [e, n, length, width, yaw_deg, conf, name, osm, canopy]   conf 0 = mapped canopy outline, 2 = inferred
  canopy = null or the bld footprints drawn as this canopy (see match() below)

Canopy outline, in order of preference:
  1. the amenity=fuel way itself when it is tagged building=roof (that is the canopy over the pumps);
  2. a building=roof / man_made=canopy way within 70 m of the station;
  3. inferred: ~20 x 12 m at the station node, or in front of the station building (towards the nearest road),
     or at the middle of a fuel site area.
Stations closer than 30 m to a canopy already placed are dropped as duplicates (node + area of the same station).

Needs shapely:  .venv/bin/python build/gas_canopies.py [--report] [--check]
"""
import gzip
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C  # noqa: E402

SOURCES = C.env_path("COUNTY_SIM_SOURCES", os.path.join(C.DATA, "sources"))
OUT = os.path.join(C.REPO, "web", "js", "gasdata.js")
INFER_L, INFER_W = 20.0, 12.0
ROADS = {"motorway_link", "trunk", "trunk_link", "primary", "primary_link", "secondary", "secondary_link",
         "tertiary", "tertiary_link", "unclassified", "residential"}


def ring_m(geom):
    return [C.enu(p["lat"], p["lon"]) for p in geom]


def area_centroid(pts):
    a = cx = cy = 0.0
    for (x0, y0), (x1, y1) in zip(pts, pts[1:] + pts[:1]):
        c = x0 * y1 - x1 * y0
        a += c; cx += (x0 + x1) * c; cy += (y0 + y1) * c
    if abs(a) < 1e-6:
        return sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts), 0.0
    return cx / (3 * a), cy / (3 * a), abs(a) / 2


def hull(pts):
    pts = sorted(set(pts))
    if len(pts) < 3:
        return pts
    cross = lambda o, a, b: (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    lo, hi = [], []
    for p in pts:
        while len(lo) >= 2 and cross(lo[-2], lo[-1], p) <= 0:
            lo.pop()
        lo.append(p)
    for p in reversed(pts):
        while len(hi) >= 2 and cross(hi[-2], hi[-1], p) <= 0:
            hi.pop()
        hi.append(p)
    return lo[:-1] + hi[:-1]


def obb(pts):
    """Minimum-area oriented box: (ce, cn, length, width, yaw_deg); yaw = compass bearing of the long side."""
    h = hull(pts)
    best = None
    for (x0, y0), (x1, y1) in zip(h, h[1:] + h[:1]):
        a = math.atan2(y1 - y0, x1 - x0)
        c, s = math.cos(a), math.sin(a)
        us = [x * c + y * s for x, y in h]
        vs = [-x * s + y * c for x, y in h]
        ar = (max(us) - min(us)) * (max(vs) - min(vs))
        if best is None or ar < best[0]:
            best = (ar, a, min(us), max(us), min(vs), max(vs))
    _, a, u0, u1, v0, v1 = best
    c, s = math.cos(a), math.sin(a)
    um, vm = (u0 + u1) / 2, (v0 + v1) / 2
    ce, cn = um * c - vm * s, um * s + vm * c
    lu, lv = u1 - u0, v1 - v0
    if lv > lu:
        lu, lv, a = lv, lu, a + math.pi / 2
    yaw = (90 - math.degrees(a)) % 180     # compass bearing of the long axis (0 = north)
    return ce, cn, lu, lv, yaw


def seg_near(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    L = dx * dx + dy * dy
    t = 0 if L == 0 else max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / L))
    qx, qy = ax + t * dx, ay + t * dy
    return math.hypot(px - qx, py - qy), qx, qy, dx, dy


def load():
    with gzip.open(os.path.join(SOURCES, "osm-3d", "overpass-3d.json.gz"), "rt") as fh:
        return json.load(fh)["elements"]


def build(els, outlines=None):
    """Canopy records; `outlines` (optional dict) gets the mapped canopy ring (local m) by record src id."""
    stations, roofs, roads = [], [], []
    for el in els:
        tg = el.get("tags") or {}
        geom = None
        if el["type"] == "way" and el.get("geometry"):
            geom = ring_m(el["geometry"])
            if len(geom) > 2 and geom[0] == geom[-1]:
                geom = geom[:-1]
        elif el["type"] == "relation":
            pts = [C.enu(p["lat"], p["lon"]) for m in el.get("members", []) if m.get("role") == "outer"
                   for p in (m.get("geometry") or [])]
            geom = pts or None
        if tg.get("highway") in ROADS and geom and el["type"] == "way":
            roads.append(geom)
        if (tg.get("building") == "roof" or tg.get("man_made") == "canopy") and geom and len(geom) >= 3:
            roofs.append({"id": f"{el['type'][0]}{el['id']}", "pts": geom, "tags": tg})
        if tg.get("amenity") != "fuel":
            continue
        name = tg.get("brand") or tg.get("name") or "gas station"
        sid = f"{el['type'][0]}{el['id']}"
        if el["type"] == "node":
            e, n = C.enu(el["lat"], el["lon"])
            stations.append({"id": sid, "name": name, "e": e, "n": n, "kind": "node", "tags": tg})
        elif geom and len(geom) >= 3:
            e, n, a = area_centroid(geom)
            kind = "roof" if tg.get("building") == "roof" else ("building" if tg.get("building") else "site")
            stations.append({"id": sid, "name": name, "e": e, "n": n, "kind": kind, "pts": geom, "area": a, "tags": tg})

    def nearest_road(e, n):
        best = None
        for r in roads:
            for a, b in zip(r, r[1:]):
                if abs(a[0] - e) > 400 and abs(b[0] - e) > 400:
                    continue
                d = seg_near(e, n, a[0], a[1], b[0], b[1])
                if best is None or d[0] < best[0]:
                    best = d
        return best

    out, used = [], set()
    rank = {"roof": 0, "building": 1, "site": 2, "node": 3}
    for st in sorted(stations, key=lambda s: rank[s["kind"]]):
        rec = None
        if st["kind"] == "roof":
            rec = (*obb(st["pts"]), 0, st["id"])
            used.add(st["id"])
            if outlines is not None:
                outlines[st["id"]] = (st["pts"], st["tags"])
        else:
            cands = []
            for r in roofs:
                if r["id"] in used or r["tags"].get("amenity") not in (None, "fuel"):
                    continue
                ce, cn, _ = area_centroid(r["pts"])
                d = math.hypot(ce - st["e"], cn - st["n"])
                if d < 70:
                    cands.append((d, r))
            if cands:
                r = min(cands, key=lambda c: c[0])[1]
                used.add(r["id"])
                rec = (*obb(r["pts"]), 0, r["id"])
                if outlines is not None:
                    outlines[r["id"]] = (r["pts"], r["tags"])
        if rec is None:
            e, n, yaw = st["e"], st["n"], None
            if st["kind"] in ("building", "site"):
                be, bn, bl, bw, byaw = obb(st["pts"])
                if st["kind"] == "building":
                    rd = nearest_road(be, bn)
                    if rd and rd[0] > 1:
                        ux, uy = (rd[1] - be) / rd[0], (rd[2] - bn) / rd[0]
                        # half the building's depth seen from the road + a drive aisle + half the canopy
                        half = 0.5 * abs(bl * math.sin(math.radians(byaw)) * ux + bl * math.cos(math.radians(byaw)) * uy) \
                            + 0.5 * bw
                        off = min(half / 2 + 6 + INFER_W / 2, max(0.0, rd[0] - INFER_W / 2 - 4))
                        e, n = be + ux * off, bn + uy * off
                        yaw = math.degrees(math.atan2(rd[3], rd[4])) % 180   # parallel to the road
                else:
                    e, n, yaw = be, bn, byaw
            if yaw is None:
                rd = nearest_road(e, n)
                yaw = math.degrees(math.atan2(rd[3], rd[4])) % 180 if rd else 0.0
            rec = (e, n, INFER_L, INFER_W, yaw, 2, st["id"])
        e, n, L, W, yaw, conf, src = rec
        if any(math.hypot(e - o[0], n - o[1]) < 30 or (conf == 2 and math.hypot(e - o[0], n - o[1]) < 45)
               for o in out):
            continue
        # a mapped outline smaller than a pump island is a kiosk roof, not the canopy: keep the place, infer size
        if conf == 0 and L * W < 60:
            L, W, conf = INFER_L, INFER_W, 2
        # outlines drawn along the roof edge can be a thin strip: a canopy over one row of pumps is still >= 7 m deep
        out.append([round(e, 1), round(n, 1), round(min(L, 80), 1), round(min(max(W, 7.0), 40), 1), round(yaw, 1), conf,
                    st["name"], src])
    out.sort(key=lambda r: (r[0], r[1]))
    return out


# ---------------------------------------------------------------- canopy footprints in the building layer
# The bld layer extrudes every footprint as a solid block with lit windows. Footprint sources (county / Overture /
# Microsoft ML) often trace a gas canopy as a building, so a block stood under (or instead of) the canopy. Each such
# footprint becomes the canopy itself: same outline, raised off the lot, no windows (web/js/gas.js draws it, the bld
# layer drops the block). Needs shapely (use .venv/bin/python).

CLEAR = 5.0             # canopy underside above the lot (m), as in web/js/gas.js
DEPTH = 0.9             # canopy fascia depth (m) for footprints whose height is only an estimate
REAL_EST = (0, 3)       # bld height source codes from measured / mapped data: 0 USGS lidar, 3 OSM (via Overture)
KIOSK_M2 = 30           # smaller unconfirmed footprints under a canopy are cashier kiosks: keep them
INFER_MAX_M2 = 250      # an unconfirmed footprint at an inferred station bigger than this may be the store: keep it
NEAR_M = 90


def ring_area(pts):
    return sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in zip(pts, pts[1:] + pts[:1])) / 2


def fingerprint(flat):
    """Vertex mean (0.01 m) + vertex count: how web/js/gasmath.js finds the same footprint in a bld tile."""
    n = len(flat) // 2
    return [round(sum(flat[0::2]) / n, 2), round(sum(flat[1::2]) / n, 2), n]


def rect_pts(e, n, L, W, yaw):
    a = math.radians(yaw)
    ax, an, bx, bn = math.sin(a), math.cos(a), math.cos(a), -math.sin(a)
    return [(e + sx * ax * L / 2 + sy * bx * W / 2, n + sx * an * L / 2 + sy * bn * W / 2)
            for sx, sy in ((1, 1), (1, -1), (-1, -1), (-1, 1))]


def post_points(poly):
    """Posts along the long centre line of the outline's box, kept inside the outline (>= 0.3 m in)."""
    from shapely.geometry import Point
    e, n, L, W, yaw = obb(list(poly.exterior.coords)[:-1])
    ax, an = math.sin(math.radians(yaw)), math.cos(math.radians(yaw))
    np_ = max(2, min(5, round(L / 10)))
    inner = poly.buffer(-0.3)
    out = []
    for j in range(np_):
        t = (j / (np_ - 1) - 0.5) * max(0.0, L - 4)
        p = (e + ax * t, n + an * t)
        if not inner.is_empty and inner.contains(Point(p)):
            out.append(p)
    if not out:
        q = poly.representative_point()
        out.append((q.x, q.y))
    return [round(v, 1) for p in out for v in p]


def flat_of(poly):
    pts = list(poly.exterior.coords)[:-1]
    if ring_area(pts) < 0:
        pts = pts[::-1]
    return [round(v, 2) for p in pts for v in p]


def slab(flat, base, height, est, min_h=None):
    """Canopy part: [flat, base, top, bottom, real, posts] (top/bottom in m above base)."""
    from shapely.geometry import Polygon
    real = est in REAL_EST and height > 1.5
    if real:
        top = height
        bot = min(min_h if min_h is not None else CLEAR, top - 0.5)
    else:
        top, bot = CLEAR + DEPTH, CLEAR
    poly = Polygon(list(zip(flat[0::2], flat[1::2])))
    return [list(flat), None if base is None else round(base, 1), round(top, 2), round(bot, 2), 1 if real else 0, post_points(poly)]


def _num(v):
    try:
        return float(str(v).split()[0])
    except (TypeError, ValueError):
        return None


def match(recs, outlines, bld, signs):
    """Pick the bld footprints under each canopy.

    bld   = [(tile_key, index, [base, height, est, flat]), ...] near the stations
    signs = {"store": [(e, n, label)], "roof": [(e, n)], "shop": [(e, n, label)], "ovroof": [(pts, height, src)]}
            store = OSM / Overture buildings that are not roofs (shops, the fuel building), roof = OSM / Overture
            roof centroids, shop = Overture convenience-store points, ovroof = Overture building=roof outlines.
    Returns {src: spec} (spec = {"how", "c": [slab...], "hide": [fp...], "cut": [[fp, flat...]...]}) and a report.
    """
    from shapely.geometry import Polygon, Point
    specs, report = {}, []
    ovroofs = [(Polygon(p).buffer(0), h, s) for p, h, s in signs.get("ovroof", [])]
    for r in recs:
        e, n, L, W, yaw, conf, name, src = r[:8]
        tags = {}
        if conf == 0 and src in outlines:
            pts, tags = outlines[src]
            P, how_p = Polygon(pts).buffer(0), "osm-roof"
        else:
            P, how_p = Polygon(rect_pts(e, n, L, W, yaw)), None
            near = [o for o in ovroofs if o[0].centroid.distance(Point(e, n)) < 40]
            if near:
                o = min(near, key=lambda o: o[0].centroid.distance(Point(e, n)))
                P, how_p = o[0], "overture-roof"
                tags = {"height": o[1]} if o[2] == "OpenStreetMap" and o[1] else {}
        Pb = P.buffer(1.0)
        min_h = _num(tags.get("min_height"))
        parts, hide, cut, kept = [], [], [], []
        for key, idx, (base, height, est, flat) in bld:
            if len(flat) < 6:
                continue
            pts = list(zip(flat[0::2], flat[1::2]))
            F = Polygon(pts).buffer(0)
            if F.is_empty or F.centroid.distance(Point(e, n)) > NEAR_M or not F.intersects(Pb):
                continue
            A = F.area
            frac = F.intersection(Pb).area / A
            c = F.centroid
            cin = P.contains(c)
            inside = lambda pt: F.contains(Point(pt[0], pt[1]))
            stores = [s[2] for s in signs.get("store", []) if inside(s)]
            shops = [s[2] for s in signs.get("shop", []) if inside(s)]
            roofed = any(inside(p) for p in signs.get("roof", [])) or any(
                F.contains(o[0].centroid) or o[0].contains(c) for o in ovroofs)
            canopy_in = F.contains(P.centroid) and F.intersection(P).area > 0.5 * P.area
            info = {"tile": key, "i": idx, "m2": round(A), "frac": round(frac, 2), "est": est, "h": height}
            if (frac > 0.5 or cin) and not stores and not (shops and not roofed):
                confirmed = roofed or conf == 0 or how_p
                if not confirmed and A < KIOSK_M2:
                    kept.append({**info, "why": "kiosk-size, kept"})
                    continue
                if not confirmed and conf == 2 and A > INFER_MAX_M2:
                    kept.append({**info, "why": "unconfirmed and store-sized at an inferred station: might be the store, kept"})
                    continue
                parts.append(slab(flat, base, height, est, min_h if roofed else None))
                hide.append(fingerprint(flat))
                report.append({"station": src, "name": name, "act": "canopy", **info})
            elif stores or shops:
                if canopy_in and how_p:
                    rest = F.difference(P.buffer(0.5))
                    geoms = [g for g in getattr(rest, "geoms", [rest]) if g.geom_type == "Polygon" and g.area >= 8]
                    geoms.sort(key=lambda g: -g.area)
                    if geoms:
                        rings = [flat_of(g.simplify(0.3, preserve_topology=True)) for g in geoms]
                        cut.append([fingerprint(flat), rings])
                        h = _num(tags.get("height"))
                        parts.append(slab(flat_of(P), base, h if h else height, 3 if h else 1, min_h))
                        report.append({"station": src, "name": name, "act": "cut", "stores": stores + shops,
                                       "left_m2": round(sum(g.area for g in geoms)), **info})
                        continue
                if frac > 0.3 or cin:
                    kept.append({**info, "why": "store: " + ", ".join(map(str, stores + shops))})
        # a mapped / Overture roof outline that the footprints cover only in part (a small trace of a long canopy) is
        # the better shape: draw the outline, still hide the footprints (keeping the best footprint's height data)
        how = ("footprint" if not cut else how_p) if parts else "guessed"
        whole = [p for p in parts if len(p[0]) >= 6]
        if how_p and whole and not cut:
            U = Polygon(list(zip(whole[0][0][0::2], whole[0][0][1::2]))).buffer(0)
            for p in whole[1:]:
                U = U.union(Polygon(list(zip(p[0][0::2], p[0][1::2]))).buffer(0))
            if U.intersection(P).area < 0.7 * P.area:
                best = max(whole, key=lambda p: Polygon(list(zip(p[0][0::2], p[0][1::2]))).area)
                h = best[2] if best[4] else (_num(tags.get("height")) or 0)
                parts = [slab(flat_of(P), best[1], h, 3 if h else 1, min_h)]
                report.append({"station": src, "name": name, "act": "outline", "why": f"footprints cover under 70% of the {how_p} outline"})
                how = how_p
        # an Overture roof outline near an inferred station with no footprint on it still beats the guessed box
        if not parts and how_p == "overture-roof":
            h = _num(tags.get("height"))
            parts = [slab(flat_of(P), None, h or 0, 3 if h else 1, min_h)]
            how = how_p
        if not parts:
            # guessed box over the station's store (the fuel building itself): slide it off the store, towards the
            # nearest road (the pumps sit between the store and the road), so the store doesn't poke through it
            sts = []
            for key, idx, (base, height, est, flat) in bld:
                if len(flat) >= 6 and any(k["tile"] == key and k["i"] == idx and k["why"].startswith("store") for k in kept):
                    sts.append(Polygon(list(zip(flat[0::2], flat[1::2]))).buffer(0))
            if sts:
                rd = None
                for line in signs.get("roads", []):
                    for a, b in zip(line, line[1:]):
                        if abs(a[0] - e) > 300 and abs(b[0] - e) > 300:
                            continue
                        d = seg_near(e, n, a[0], a[1], b[0], b[1])
                        if rd is None or d[0] < rd[0]:
                            rd = d
                c0 = sts[0].centroid
                ux, uy = (rd[1] - c0.x, rd[2] - c0.y) if rd else (e - c0.x, n - c0.y)
                d = math.hypot(ux, uy)
                if d > 0.5:
                    ux, uy = ux / d, uy / d
                    for step in range(1, 31):
                        Q = Polygon(rect_pts(e + ux * step, n + uy * step, L, W, yaw))
                        if all(Q.intersection(s).area < 0.05 * s.area for s in sts):
                            r[0], r[1] = round(e + ux * step, 1), round(n + uy * step, 1)
                            report.append({"station": src, "name": name, "act": "moved",
                                           "why": f"guessed box slid {step} m off the store towards the road"})
                            P = Q
                            break
        if not parts:
            # guessed box: say when it sits over a building we keep (the store may show through it)
            for key, idx, (base, height, est, flat) in bld:
                if len(flat) < 6:
                    continue
                F = Polygon(list(zip(flat[0::2], flat[1::2]))).buffer(0)
                if F.is_empty or not F.intersects(P):
                    continue
                fr = F.intersection(P).area / F.area
                if fr > 0.2 and not any(k["tile"] == key and k["i"] == idx for k in kept):
                    kept.append({"tile": key, "i": idx, "m2": round(F.area), "frac": round(fr, 2), "est": est, "h": height,
                                 "why": "under the guessed box, not confirmed as a canopy: kept"})
        if parts:
            spec = {"how": how, "c": parts, "hide": hide, "cut": cut}
            specs[src] = spec
        for k in kept:
            report.append({"station": src, "name": name, "act": "kept", **k})
    return specs, report


def load_bld(recs):
    out, seen = [], set()
    root = os.path.join(C.TILES, "bld", "15")
    for r in recs:
        la, lo = C.from_enu(r[0], r[1])
        x, y = C.latlng_to_tile(la, lo, 15)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                k = (x + dx, y + dy)
                if k in seen:
                    continue
                seen.add(k)
                p = os.path.join(root, str(k[0]), f"{k[1]}.json")
                if os.path.exists(p):
                    with open(p) as fh:
                        for i, it in enumerate(json.load(fh)["b"]):
                            out.append((f"15/{k[0]}/{k[1]}", i, it))
    return out


def load_signs(els):
    signs = {"store": [], "roof": [], "shop": [], "ovroof": [], "roads": []}
    for el in els:
        tg = el.get("tags") or {}
        if el["type"] == "way" and tg.get("highway") in ROADS and el.get("geometry"):
            signs["roads"].append(ring_m(el["geometry"]))
        if el["type"] != "way" or not el.get("geometry") or not (tg.get("building") or tg.get("man_made") == "canopy"):
            continue
        g = ring_m(el["geometry"])
        if len(g) > 3 and g[0] == g[-1]:
            g = g[:-1]
        if len(g) < 3:
            continue
        ce, cn, _ = area_centroid(g)
        if tg.get("building") == "roof" or tg.get("man_made") == "canopy":
            signs["roof"].append((ce, cn))
        else:
            signs["store"].append((ce, cn, f"osm w{el['id']} {tg.get('shop') or tg.get('amenity') or tg.get('building')}"))
    ov = os.path.join(SOURCES, "overture")
    with gzip.open(os.path.join(ov, "buildings.geojson.gz"), "rt") as fh:
        for f in json.load(fh)["features"]:
            p, g = f["properties"], f["geometry"]
            if not (p.get("class") or p.get("name")):
                continue
            ring = g["coordinates"][0] if g["type"] == "Polygon" else g["coordinates"][0][0]
            pts = [C.enu(la, lo) for lo, la, *_ in ring][:-1]
            ce, cn, _ = area_centroid(pts)
            if p.get("class") == "roof":
                signs["roof"].append((ce, cn))
                signs["ovroof"].append((pts, p.get("height"), p.get("src")))
            else:
                signs["store"].append((ce, cn, f"overture {p.get('class') or p.get('name')}"))
    with gzip.open(os.path.join(ov, "places.geojson.gz"), "rt") as fh:
        for f in json.load(fh)["features"]:
            p = f["properties"]
            if p.get("category") == "convenience_store":
                lo, la = f["geometry"]["coordinates"][:2]
                signs["shop"].append((*C.enu(la, lo), "overture place convenience_store"))
    return signs


def apply_specs(recs, specs):
    """Footprint canopies: the record's box becomes the box of the canopy outline(s) (pool and glow follow it)."""
    for r in recs:
        sp = specs.get(r[7])
        if not sp:
            r.append(None)
            continue
        pts = [(f[i], f[i + 1]) for c in sp["c"] for f in [c[0]] for i in range(0, len(f), 2)]
        e, n, L, W, yaw = obb(pts)
        r[0:5] = [round(e, 1), round(n, 1), round(L, 1), round(W, 1), round(yaw, 1)]
        r.append(sp)
    return recs


def main():
    els = load()
    outlines = {}
    recs = build(els, outlines)
    specs, report = match(recs, outlines, load_bld(recs), load_signs(els))
    apply_specs(recs, specs)
    n_inf = sum(1 for r in recs if r[5] == 2)
    body = ",\n".join("  " + json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in recs)
    js = ("// GENERATED by build/gas_canopies.py from the cached OSM extract (sources/osm-3d) and the bld tiles\n"
          f"// (tiles/{C.TILES_VERSION}/bld) - do not edit. Data (c) OpenStreetMap contributors, ODbL 1.0; footprints as in the bld layer.\n"
          "// Record: [e, n, length, width, yaw_deg, conf, name, osm, canopy]. conf 0 = mapped (OSM building=roof), 2 = inferred.\n"
          "// canopy = null (generic box, ~20 x 12 m when inferred) or {how, c: [[flat, base, top, bottom, real, posts]],\n"
          "//   hide: [[mean_e, mean_n, nverts]] bld footprints drawn as this canopy, cut: [[fingerprint, [flat...]]] store\n"
          "//   footprints merged with the canopy, redrawn without it}\n"
          f"export const GAS_BLD_VERSION = {json.dumps(C.TILES_VERSION)};\n"
          f"export const GAS_CANOPIES = [\n{body},\n];\n")
    if "--report" in sys.argv:
        for x in report:
            print(json.dumps(x, ensure_ascii=False))
    if "--check" in sys.argv:
        cur = open(OUT).read() if os.path.exists(OUT) else ""
        print("up to date" if cur == js else "STALE")
        return 0 if cur == js else 1
    with open(OUT, "w") as fh:
        fh.write(js)
    nfp = sum(1 for r in recs if r[8])
    print(f"{len(recs)} canopies ({len(recs) - n_inf} mapped, {n_inf} inferred; {nfp} drawn from footprints, "
          f"{sum(len(r[8]['hide']) for r in recs if r[8])} blocks become canopies, "
          f"{sum(len(r[8]['cut']) for r in recs if r[8])} store footprints cut) -> {OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
