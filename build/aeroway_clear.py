"""Tree-free zones around every runway, taxiway, apron and helipad in the county (used by build/trees.py).

Lewis (2026-12-27): "trees are in the middle of the airport, so i can't take off." The flora build placed NLCD canopy
trees across Front Royal-Warren County Airport. Every aeroway in our extracts now gets a clear zone, county-wide:

  runway / airstrip  RUNWAY_HALF_M each side of the centreline, extended RUNWAY_END_M beyond each runway end
  taxiway            TAXIWAY_HALF_M each side of the centreline
  apron              the apron polygon + APRON_PAD_M
  helipad            the pad polygon + HELIPAD_PAD_M, or HELIPAD_R_M around a pad mapped as a point
  aerodrome          the grass / infield inside the aerodrome boundary: no trees except where NLCD (via the CDL
                     forest classes) or OSM woods mark real woodland; the runway zones above still win there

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
