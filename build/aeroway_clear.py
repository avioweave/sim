"""Tree-free zones around every runway, taxiway, apron and helipad in the county (used by build/trees.py).

Lewis (2026-12-27): "trees are in the middle of the airport, so i can't take off." The flora build placed NLCD canopy
trees across Front Royal-Warren County Airport. Every aeroway in our extracts now gets a clear zone, county-wide:

  runway / airstrip  RUNWAY_HALF_M each side of the centreline, extended RUNWAY_END_M beyond each runway end
  taxiway            TAXIWAY_HALF_M each side of the centreline
  apron              the apron polygon + APRON_PAD_M
  helipad            the pad polygon + HELIPAD_PAD_M, or HELIPAD_R_M around a pad mapped as a point
  aerodrome          the grass / infield inside the aerodrome boundary: no trees except where NLCD (via the CDL
                     forest classes) or OSM woods mark real woodland; the runway zones above still win there
  approach surfaces  beyond FRR's runway ends, trees above the AC 150/5300-13B Table 3-2 approach surface (20:1)
                     are topped under it or cut (approach_* below; applied per tile by build/trees.py and
                     build/approach_clear.py)

Numbers are approximations chosen generously, not survey values. Reference: FAA Advisory Circular 150/5300-13B,
Airport Design (runway design standards, chapter 3 and the design standards matrix in its appendix). Roughly, for
small-aircraft runways like FRR's (RDC B-I / B-II, visual or not lower than 1 mile): the runway safety area (RSA) is
120-150 ft wide and runs 240-300 ft past the runway end; the runway object free area (ROFA) is 250-500 ft wide
(~38-76 m each side of the centreline) and also runs 240-300 ft past the end; the runway protection zone (RPZ)
starts 200 ft past the end and is 1,000 ft long (to ~1,200 ft, ~366 m). We clear ~75 m each side (the widest ROFA
half-width) and 300 m past each end (most of the RPZ), which keeps the departure path open. Taxiway object free
areas for small aircraft are roughly 80-130 ft wide (~12-20 m each side): we use 20 m.

Sources: OpenStreetMap aeroway=* (ODbL; `raw/overpass-aeroway-place.json`, falling back to `sources/osm-3d`) and the
FAA Aeronautical Data Delivery Service runway polygons (`sources/faa-aeronautical/runways.geojson.gz`, U.S. federal,
public domain), which add runway and helipad outlines that OSM lacks (private grass strips, heliports).
"""
import gzip
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C  # noqa: E402

RUNWAY_HALF_M = 75.0      # each side of the runway centreline (~ROFA half-width, approximation)
RUNWAY_END_M = 300.0      # beyond each runway end (RSA/ROFA length + most of the RPZ, approximation)
TAXIWAY_HALF_M = 20.0     # each side of a taxiway centreline (~TOFA half-width, approximation)
APRON_PAD_M = 10.0
HELIPAD_PAD_M = 15.0
HELIPAD_R_M = 25.0        # pads mapped only as a point
WOOD_CLASSES = (141, 142, 143)   # NLCD deciduous / evergreen / mixed forest (carried in the CDL raster)


def _osm_elements(data_dir, sources):
    """aeroway elements with geometry [(type, id, tags, [(lon, lat), ...])]."""
    raw = os.path.join(data_dir, "raw", "overpass-aeroway-place.json")
    out = []
    if os.path.exists(raw):
        with open(raw) as fh:
            els = json.load(fh)["elements"]
        for el in els:
            t = el.get("tags", {})
            if "aeroway" not in t:
                continue
            if el["type"] == "node":
                out.append(("node", el["id"], t, [(el["lon"], el["lat"])]))
            elif el.get("geometry"):
                out.append((el["type"], el["id"], t, [(p["lon"], p["lat"]) for p in el["geometry"]]))
        return out
    p = os.path.join(sources, "osm-3d", "overpass-3d.json.gz")
    if not os.path.exists(p):
        return out
    els = json.load(gzip.open(p, "rt"))["elements"]
    nodes = {e["id"]: (e["lon"], e["lat"]) for e in els if e["type"] == "node" and "lon" in e}
    for el in els:
        t = el.get("tags", {})
        if "aeroway" not in t:
            continue
        if el["type"] == "node":
            out.append(("node", el["id"], t, [(el["lon"], el["lat"])]))
        elif el["type"] == "way" and all(n in nodes for n in el.get("nodes", [])):
            out.append(("way", el["id"], t, [nodes[n] for n in el["nodes"]]))
    return out


def _faa_runways(sources):
    p = os.path.join(sources, "faa-aeronautical", "runways.geojson.gz")
    if not os.path.exists(p):
        return []
    return json.load(gzip.open(p, "rt"))["features"]


def runway_zone(line, half=RUNWAY_HALF_M, end=RUNWAY_END_M):
    """Centreline (projected metres) extended `end` past both ends, buffered `half` each side with flat caps."""
    import shapely
    c = list(line.coords)
    if len(c) < 2:
        return shapely.Point(c[0]).buffer(half + end)

    def ext(p, q):          # point `end` beyond p, away from q
        dx, dy = p[0] - q[0], p[1] - q[1]
        L = math.hypot(dx, dy) or 1.0
        return (p[0] + dx / L * end, p[1] + dy / L * end)
    c = [ext(c[0], c[1])] + c + [ext(c[-1], c[-2])]
    return shapely.LineString(c).buffer(half, cap_style="flat", join_style="round")


def _poly_axis(poly):
    """Long axis of a (rotated-rectangle) runway outline as a 2-point LineString."""
    import shapely
    r = shapely.minimum_rotated_rectangle(poly)
    p = list(r.exterior.coords)[:4]
    e = [(math.dist(p[i], p[(i + 1) % 4]), i) for i in range(4)]
    _, i = min(e)                  # a short side; its midpoint and the opposite one make the axis
    a = ((p[i][0] + p[(i + 1) % 4][0]) / 2, (p[i][1] + p[(i + 1) % 4][1]) / 2)
    j = (i + 2) % 4
    b = ((p[j][0] + p[(j + 1) % 4][0]) / 2, (p[j][1] + p[(j + 1) % 4][1]) / 2)
    return shapely.LineString([a, b])


def zones(proj, area=None, data_dir=None, sources=None):
    """Clear zones in projected metres. `proj(lons, lats) -> (xs, ys)`; `area` (projected) limits features.

    Returns {"hard": geometry (no trees at all), "infield": geometry (aerodrome land: woodland only),
             "runways": [(label, zone geometry, centreline)], "features": {kind: count}}.
    """
    import shapely
    from shapely.ops import unary_union
    data_dir = data_dir or C.DATA
    sources = sources or C.env_path("COUNTY_SIM_SOURCES", os.path.join(C.DATA, "sources"))

    def P(pts):
        xs, ys = proj([p[0] for p in pts], [p[1] for p in pts])
        return list(zip(list(xs), list(ys)))

    hard, infield, runways, counts = [], [], [], {}

    def keep(g):
        return area is None or g.intersects(area)

    for typ, oid, t, pts in _osm_elements(data_dir, sources):
        kind = t.get("aeroway")
        xy = P(pts)
        closed = len(xy) >= 4 and xy[0] == xy[-1]
        g = None
        label = f"OSM {typ} {oid} {kind}" + (f" {t['ref']}" if t.get("ref") else "") + (f" ({t['name']})" if t.get("name") else "")
        if kind in ("runway", "airstrip") and len(xy) >= 2:
            if closed:       # runway mapped as an area: use its long axis
                line = _poly_axis(shapely.Polygon(xy))
            else:
                line = shapely.LineString(xy)
            g = runway_zone(line)
            if keep(g):
                runways.append((label, g, line))
        elif kind == "taxiway" and len(xy) >= 2:
            g = (shapely.Polygon(xy).buffer(TAXIWAY_HALF_M) if closed else shapely.LineString(xy).buffer(TAXIWAY_HALF_M))
        elif kind == "apron" and closed:
            g = shapely.Polygon(xy).buffer(0).buffer(APRON_PAD_M)
        elif kind in ("helipad", "heliport"):
            g = shapely.Polygon(xy).buffer(0).buffer(HELIPAD_PAD_M) if closed else shapely.Point(xy[0]).buffer(HELIPAD_R_M)
        elif kind == "aerodrome" and closed:
            a = shapely.Polygon(xy).buffer(0)
            if keep(a):
                infield.append(a)
                counts["aerodrome"] = counts.get("aerodrome", 0) + 1
            continue
        if g is not None and keep(g):
            hard.append(g)
            counts[kind] = counts.get(kind, 0) + 1

    for f in _faa_runways(sources):
        pr = f["properties"]
        try:
            ring = f["geometry"]["coordinates"][0]
        except (KeyError, IndexError, TypeError):
            continue
        poly = shapely.Polygon(P(ring)).buffer(0)
        if poly.is_empty or not keep(poly.buffer(RUNWAY_END_M)):
            continue
        des = str(pr.get("DESIGNATOR") or "")
        if des.upper().startswith("H"):
            g = poly.buffer(HELIPAD_PAD_M)
            counts["faa_helipad"] = counts.get("faa_helipad", 0) + 1
        else:
            line = _poly_axis(poly)
            g = runway_zone(line)
            runways.append((f"FAA runway {des} ({pr.get('LENGTH')} x {pr.get('WIDTH')} ft {pr.get('COMP_CODE')})", g, line))
            counts["faa_runway"] = counts.get("faa_runway", 0) + 1
        hard.append(g)

    return {"hard": unary_union(hard) if hard else shapely.GeometryCollection(),
            "infield": unary_union(infield) if infield else shapely.GeometryCollection(),
            "runways": runways, "features": counts}


# ---- approach surfaces (obstruction clearing on final approach) -------------------------------------------------
# The fixed RUNWAY_END_M clear zone keeps the departure path open, but on a 3 degree final the runway still hid behind
# trees standing past it (87 flora trees above a 20:1 slope short of runway 10, 27 short of 28). Real airports keep
# the approach surface clear by cutting or topping trees that penetrate it (AC 150/5300-13B Chg 1, paragraph 3.6.1,
# Standards item 1: "Visual runway (Table 3-2) approach surfaces are clear of obstacles"; Design Considerations item 2:
# protect runway ends from "natural vegetation growth that could penetrate the approach surfaces"). Trees BELOW the surface stay, so the clearing follows the slope and the
# terrain instead of a fixed stripe.
#
# Which surface: FAA NASR (effective 2026-12-24, APT_RWY / APT_RWY_END) lists FRR runway 10/28 at a 12,500 lb gross
# weight (small airplanes), both ends FAR Part 77 category A(V) (utility, visual), 3 degree visual glide path,
# runway 10 marking BSC (basic) and runway 28 NPI (non-precision). The matching row of AC 150/5300-13B Chg 1
# Table 3-2 "Visual Approach Surfaces" is Surface 2, "Approach end of runways serving small airplanes with approach
# speeds of 50 knots or more" (a light single approaches at ~60-70 kt):
#   A = 250 ft (76 m)    width at the threshold (the surface begins at the threshold, Table 3-2 note 1)
#   B = 700 ft (213 m)   outer width
#   C = 2,250 ft (686 m) length over which the width flares from A to B
#   D = 2,750 ft (838 m) further length at width B
#   slope 20:1, starting at the threshold elevation (Figure 3-3)
# Table 3-3 (Surface 4, 20:1, starts 200 ft out, 400 -> 3,400 ft wide, 10,000 ft long) applies to runway ends with
# a circling or lateral-guidance instrument procedure; NASR's Part 77 code for runway 28 is visual, so the sim uses
# Table 3-2 at both ends (APPROACH_SURFACE below is the one place to change that).
FT = 0.3048
APPROACH_SURFACE = {"source": "FAA AC 150/5300-13B Chg 1, Table 3-2, Surface 2",
                    "a_ft": 250.0, "b_ft": 700.0, "c_ft": 2250.0, "d_ft": 2750.0, "slope": 20.0}
# Soft edge: beside the trapezoid the allowed height rises 1 m per 7 m sideways (the 7:1 of the 14 CFR 77.19(e)
# transitional surfaces) for FEATHER_M, so the cut fades into the woods instead of ending in a straight wall. This is
# a look choice, not an AC 150/5300-13B requirement.
TRANSITION_SLOPE = 7.0
FEATHER_M = 60.0
# A penetrating tree is topped (height capped just under the surface) when the topped tree keeps at least
# CAP_MIN_SHARE of its height and CAP_MIN_M metres; otherwise it is removed (cut), as obstruction clearing does.
CAP_MIN_M = 6.0
CAP_MIN_SHARE = 0.6


def approach_surfaces(proj, rwy=None):
    """One dict per runway end: threshold (x, y) in projected metres, outward unit vector (ux, uy) pointing away from
    the runway along the extended centreline, threshold elevation (m) and the APPROACH_SURFACE dimensions (m)."""
    if rwy is None:
        from airport import FAA_RWY as rwy
    ends = rwy["ends"]
    ids = list(ends)
    xy = {}
    for k in ids:
        xs, ys = proj([ends[k]["lon"]], [ends[k]["lat"]])
        xy[k] = (float(list(xs)[0]), float(list(ys)[0]))
    s = APPROACH_SURFACE
    out = []
    for a, b in ((ids[0], ids[1]), (ids[1], ids[0])):
        dx, dy = xy[a][0] - xy[b][0], xy[a][1] - xy[b][1]
        L = math.hypot(dx, dy)
        out.append({"runway": a, "x": xy[a][0], "y": xy[a][1], "ux": dx / L, "uy": dy / L,
                    "elev_m": ends[a]["elev_ft"] * FT, "a": s["a_ft"] * FT, "b": s["b_ft"] * FT,
                    "c": s["c_ft"] * FT, "d": s["d_ft"] * FT, "slope": s["slope"], "source": s["source"]})
    return out


def approach_ceiling(surfs, xs, ys, feather=True):
    """Highest allowed object top (absolute metres) at each point; +inf outside every surface (and its feather).
    Returns (ceiling, end index or -1, inside the trapezoid itself)."""
    import numpy as np
    xs, ys = np.asarray(xs, float), np.asarray(ys, float)
    ceil = np.full(len(xs), np.inf)
    which = np.full(len(xs), -1)
    core = np.zeros(len(xs), bool)
    for i, s in enumerate(surfs):
        rx, ry = xs - s["x"], ys - s["y"]
        d = rx * s["ux"] + ry * s["uy"]                       # along the extended centreline, away from the runway
        lat = np.abs(-rx * s["uy"] + ry * s["ux"])           # sideways
        hw = s["a"] / 2 + (s["b"] - s["a"]) / 2 * np.clip(d / s["c"], 0, 1)
        z = s["elev_m"] + np.maximum(d, 0) / s["slope"]
        along = (d >= 0) & (d <= s["c"] + s["d"])
        inside = along & (lat <= hw)
        lim = np.where(inside, z, np.inf)
        if feather:
            band = along & (lat > hw) & (lat <= hw + FEATHER_M)
            lim = np.where(band, z + (lat - hw) / TRANSITION_SLOPE, lim)
        better = lim < ceil
        ceil = np.where(better, lim, ceil)
        which = np.where(better, i, which)
        core |= inside
    return ceil, which, core


def flora_dtype():
    import numpy as np
    return np.dtype([("x", "<u2"), ("y", "<u2"), ("g", "<i2"), ("h4", "u1"), ("cr", "u1"), ("sp", "u1"), ("fl", "u1"),
                     ("prop", "<u2")])


def record_lnglat(rec, X, Y, z=15):
    """lng, lat of flora records in z15 tile (X, Y), from the quantised record position."""
    import numpy as np
    fx = X + rec["x"] / 65536.0
    fy = Y + rec["y"] / 65536.0
    lng = fx / 2 ** z * 360.0 - 180.0
    lat = np.degrees(np.arctan(np.sinh(math.pi * (1 - 2 * fy / 2 ** z))))
    return lng, lat


def approach_filter(rec, X, Y, surfs, proj, z=15):
    """Apply the approach-surface rule to one flora tile's records (works on the quantised values, so a fresh
    build/trees.py run and build/approach_clear.py on an existing tile give the same bytes).

    Returns (records kept, with topped heights, {"removed": {end: n}, "capped": {end: n}})."""
    import numpy as np
    stats = {"removed": {}, "capped": {}}
    if len(rec) == 0:
        return rec, stats
    lng, lat = record_lnglat(rec, X, Y, z)
    xs, ys = proj(lng, lat)
    ceil, which, _ = approach_ceiling(surfs, np.asarray(xs), np.asarray(ys))
    g = rec["g"].astype(np.float64) / 10.0
    h = rec["h4"].astype(np.float64) / 4.0
    allow = ceil - g                                          # allowed height above the tree's ground
    pen = (g + h) > ceil
    if not pen.any():
        return rec, stats
    h4cap = np.floor(np.clip(allow, 0, 63.75) * 4)            # highest 0.25 m step at or under the surface
    cap = pen & (h4cap / 4.0 >= CAP_MIN_M) & (h4cap / 4.0 >= CAP_MIN_SHARE * h)
    cut = pen & ~cap
    out = rec.copy()
    out["h4"] = np.where(cap, h4cap, out["h4"]).astype(np.uint8)
    # a topped tree keeps a crown in proportion (never wider than 0.6 x its new height, as trees.py sizes them)
    cr_max = np.floor(out["h4"] / 4.0 * 0.6 * 10).clip(5, 255)
    out["cr"] = np.where(cap, np.minimum(out["cr"], cr_max), out["cr"]).astype(np.uint8)
    for i, s in enumerate(surfs):
        r = s["runway"]
        stats["removed"][r] = int((cut & (which == i)).sum())
        stats["capped"][r] = int((cap & (which == i)).sum())
    return out[~cut], stats


def approach_tiles(surfs, inv_proj, z=15):
    """z15 tiles (X, Y) touched by any approach surface plus its feather."""
    tiles = set()
    for s in surfs:
        L = s["c"] + s["d"]
        w = s["b"] / 2 + FEATHER_M
        px, py = -s["uy"], s["ux"]
        pts = []
        for d in (0.0, L):
            for t in (-w, w):
                pts.append((s["x"] + s["ux"] * d + px * t, s["y"] + s["uy"] * d + py * t))
        lngs, lats = inv_proj([p[0] for p in pts], [p[1] for p in pts])
        lngs, lats = list(lngs), list(lats)
        import common as C
        cs = [C.latlng_to_tile(la, lo, z) for la, lo in zip(lats, lngs)]
        for X in range(min(c[0] for c in cs), max(c[0] for c in cs) + 1):
            for Y in range(min(c[1] for c in cs), max(c[1] for c in cs) + 1):
                tiles.add((X, Y))
    return sorted(tiles)


def clear_mask(z, xs, ys, woodland=None, osm_mapped=None):
    """True where a tree must go: inside a hard zone, or inside an aerodrome on non-woodland land.

    `woodland` (bool per point) keeps real woods inside the aerodrome boundary; `osm_mapped` keeps individually
    mapped OSM trees there (still dropped inside hard zones)."""
    import numpy as np
    import shapely
    xs, ys = np.asarray(xs, float), np.asarray(ys, float)
    out = np.zeros(len(xs), bool)
    if len(xs) == 0:
        return out
    if not z["hard"].is_empty:
        shapely.prepare(z["hard"])
        out |= shapely.contains_xy(z["hard"], xs, ys)
    if not z["infield"].is_empty:
        shapely.prepare(z["infield"])
        inf = shapely.contains_xy(z["infield"], xs, ys)
        spare = np.zeros(len(xs), bool)
        if woodland is not None:
            spare |= np.asarray(woodland, bool)
        if osm_mapped is not None:
            spare |= np.asarray(osm_mapped, bool)
        out |= inf & ~spare
    return out
