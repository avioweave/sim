"""Airport surfaces: paved runway with FAA markings, taxiways, apron and helipads, from OpenStreetMap aeroway data.

    COUNTY_SIM_DATA=<data dir> .venv/bin/python build/airport.py [--check]

Lewis (2026-12-29): "runway is missing for airport in the sim". Until now the runway existed only as a line for the
plane spawn (build/layers.py build_runway -> routes/airport.json) and as pixels in the aerial photo, so the static
demo (no aerials) showed grass. This writes `<data>/routes/airport-surfaces.json`: flat (east, north) triangle
meshes that web/js/airport.js drapes on the drawn terrain.

Inputs
  OpenStreetMap (ODbL) `raw/overpass-aeroway-place.json`: aeroway=runway way 88611347 (ref 10/28; no width tag),
    aeroway=taxiway ways, aeroway=apron, aeroway=helipad polygons.
  routes/airport.json (build/layers.py): the OSM runway centreline the plane spawns on. The runway is painted along
    exactly this line, so the spawn stays on the painted centreline.
  FAA NASR 28-day subscription, effective 2026-12-24 (APT_RWY.csv / APT_RWY_END.csv, U.S. federal, public domain):
    FRR runway 10/28 is 3,008 x 75 ft asphalt; runway 10 end 38.91727813 N 78.25865002 W, marking BSC (basic);
    runway 28 end 38.91774616 N 78.24809683 W, marking NPI (non-precision); no displaced thresholds. The numbers are
    kept below (FAA_RWY) so a public build does not need the NASR files; `--check` compares them with the CSVs when
    they are present (COUNTY_SIM_SOURCES/faa-nasr).

Markings (FAA AC 150/5340-1M with Change 1, Standards for Airport Markings; Figure A-2 non-precision, Figure A-3
visual, Figure A-6 numerals, Table 2-1, Table 2-2):
  both ends   landing designator "10" / "28": numerals 60 ft tall, 20 ft wide ("1" 7 ft), vertical strokes 5 ft,
              horizontal strokes 10 ft, 15 ft apart, the pair centred on the centreline
  runway 10   BSC = visual runway markings: designator 20 ft from the threshold, centreline 40 ft past the numbers
  runway 28   NPI = non-precision: 6 threshold stripes (75 ft width, Table 2-2), 150 x 5.75 ft, 5.75 ft apart, the
              inner pair 11.5 ft apart, starting 20 ft from the threshold; designator 40 ft past them; centreline 40 ft
              past the numbers
  centreline  120 ft stripes, 80 ft gaps, 18 in wide (the non-precision minimum; the runway has one NPI end); the
              length is fitted by shortening a few stripes and gaps near the middle (>= 80 ft / >= 40 ft), as the AC asks
  not drawn   aiming points (only required on runways >= 4,200 ft, Table 2-1 notes 2-3), edge stripes (only where
              the full pavement width is not usable, note 4), touchdown zone (precision only)
Glyphs are built from the Figure A-6 rectangles with simplified corners (no chamfers).

Taxiways: OSM has no width tags here, so every taxiway is 25 ft (7.62 m) wide, the AC 150/5300-13B Taxiway Design
Group 1A/1B width (a documented default, not a measurement), with a continuous yellow centreline 12 in wide (AIM
2-3-4: 6-12 in) that stops at the runway edge. No hold-short markings: OSM has no aeroway=holding_position here.
Apron and helipads: the OSM polygons as drawn; helipads get pad pavement only (no "H": we don't know which pads are
painted). Point-only heliports are skipped.

Every polygon is cut into <= GRID m cells in the runway frame and triangulated per cell, so the client can drape
each vertex on the terrain without the ground poking through.
"""
import csv
import hashlib
import json
import math
import os
import sys

import shapely
from shapely.geometry import LineString, Polygon, box
from shapely.ops import unary_union
from shapely import affinity

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C  # noqa: E402

FT = 0.3048
GRID = 6.0                      # metres: mesh cell size (drape resolution)
TAXIWAY_W = 25 * FT             # AC 150/5300-13B TDG 1A/1B taxiway width (default; OSM has no width)
TAXI_LINE_W = 1.0 * FT          # 12 in yellow taxiway centreline
CENTRE_W = 18 / 12 * FT         # 18 in runway centreline (non-precision minimum)

# FAA NASR (effective 2026-12-24) for FRR runway 10/28; see the module docstring
FAA_RWY = {
    "id": "10/28", "length_ft": 3008, "width_ft": 75, "surface": "ASPH", "nasr_effective": "2026-12-24",
    "ends": {
        "10": {"lat": 38.91727813, "lon": -78.25865002, "marking": "BSC", "elev_ft": 693.0},
        "28": {"lat": 38.91774616, "lon": -78.24809683, "marking": "NPI", "elev_ft": 703.5},
    },
}
OSM_RUNWAY_WAY = 88611347

# Figure A-6 glyphs in feet: (x right, y up from the edge nearest the threshold); union of boxes / quads
GLYPH_W = {"0": 20, "1": 7, "2": 20, "8": 20}


def glyph(ch):
    b = lambda x0, y0, x1, y1: box(x0, y0, x1, y1)
    if ch == "0":
        return b(0, 0, 20, 60).difference(b(5, 10, 15, 50))
    if ch == "1":
        return unary_union([b(2, 0, 7, 60), b(0, 50, 2, 60)])
    if ch == "2":
        return unary_union([b(0, 50, 20, 60), b(0, 44, 5, 50), b(15, 34, 20, 50),
                            Polygon([(0, 10), (6.5, 10), (20, 34), (20, 40), (15, 40), (15, 36.5)]), b(0, 0, 20, 10)])
    if ch == "8":
        return unary_union([b(0, 0, 5, 60), b(15, 0, 20, 60), b(0, 50, 20, 60), b(0, 0, 20, 10), b(0, 26, 20, 33)])
    raise ValueError(ch)


def designator(text):
    """Polygon of a runway number in feet, centred on x = 0, bottom edge at y = 0."""
    parts, x = [], 0.0
    for i, ch in enumerate(text):
        if i:
            x += 15
        parts.append(affinity.translate(glyph(ch), x, 0))
        x += GLYPH_W[ch]
    return affinity.translate(unary_union(parts), -x / 2, 0)


def centreline_stripes(L, mid=None):
    """(start, length) stripes in feet over a marking length L: 120/80 pattern; the stripes and gaps that are
    shortened to fit sit as close as possible to `mid` (the runway midpoint, in the same feet; default L / 2)."""
    n = math.ceil((L + 80) / 200)
    deficit = 200 * n - 80 - L
    if deficit <= 1e-6:
        return [(i * 200, 120) for i in range(n)]
    for m in range(1, n + 1):            # m middle stripes and their m - 1 inner gaps share the cut evenly
        f = 1 - deficit / (m * 120 + (m - 1) * 80)
        if 120 * f >= 80 and 80 * f >= 40:
            break
    else:
        raise ValueError("cannot fit centreline")
    mid = L / 2 if mid is None else mid
    sec = m * 120 * f + (m - 1) * 80 * f
    k1 = min(range(n - m + 1), key=lambda k: abs(k * 200 + sec / 2 - mid))
    out, x = [], 0.0
    for i in range(n):
        short = k1 <= i < k1 + m
        s = 120 * f if short else 120
        out.append((x, s))
        g = 80 * f if (short and i < k1 + m - 1) else 80
        x += s + g
    assert abs(out[-1][0] + out[-1][1] - L) < 1e-6, (out[-1], L)
    return out


class Frame:
    """Runway frame: a along the OSM centreline from the west end, c to the left (north side)."""

    def __init__(self, w, e):
        self.o = w
        L = math.dist(w, e)
        self.u = ((e[0] - w[0]) / L, (e[1] - w[1]) / L)
        self.v = (-self.u[1], self.u[0])

    def local(self, p):
        dx, dy = p[0] - self.o[0], p[1] - self.o[1]
        return (dx * self.u[0] + dy * self.u[1], dx * self.v[0] + dy * self.v[1])

    def world(self, a, c):
        return (self.o[0] + a * self.u[0] + c * self.v[0], self.o[1] + a * self.u[1] + c * self.v[1])


def mesh(geom, fr, grid=GRID):
    """Triangulate a local-frame (a, c) polygon into <= grid cells -> {"v": [e, n, ...], "i": [...]}."""
    verts, index, tris = [], {}, []
    if geom.is_empty:
        return {"v": [], "i": []}
    a0, c0, a1, c1 = geom.bounds
    ia0, ia1 = math.floor(a0 / grid), math.ceil(a1 / grid)
    ic0, ic1 = math.floor(c0 / grid), math.ceil(c1 / grid)

    def vid(a, c):
        e, n = fr.world(a, c)
        k = (round(e, 2), round(n, 2))
        if k not in index:
            index[k] = len(verts) // 2
            verts.extend(k)
        return index[k]

    for i in range(ia0, ia1):
        for j in range(ic0, ic1):
            cell = box(i * grid, j * grid, (i + 1) * grid, (j + 1) * grid)
            if not geom.intersects(cell):
                continue
            piece = geom.intersection(cell)
            if piece.is_empty or piece.area < 1e-4:
                continue
            for t in shapely.constrained_delaunay_triangles(piece).geoms:
                if t.area < 1e-5:
                    continue
                cs = list(t.exterior.coords)[:3]
                ids = [vid(*p) for p in cs]
                # counter-clockwise in (e, n) so the face points up in three.js (x = e, z = -n)
                (e0, n0), (e1, n1), (e2, n2) = [(verts[2 * q], verts[2 * q + 1]) for q in ids]
                if (e1 - e0) * (n2 - n0) - (n1 - n0) * (e2 - e0) < 0:
                    ids = [ids[0], ids[2], ids[1]]
                tris.extend(ids)
    return {"v": verts, "i": tris}


def load_osm(data):
    with open(os.path.join(data, "raw", "overpass-aeroway-place.json")) as fh:
        els = json.load(fh)["elements"]
    out = []
    for el in els:
        t = el.get("tags", {})
        if el["type"] == "way" and t.get("aeroway") and el.get("geometry"):
            out.append((el["id"], t, [C.enu(p["lat"], p["lon"]) for p in el["geometry"]]))
    return out


def nasr_check(sources):
    """Compare FAA_RWY with the NASR CSVs when they are present; returns a list of differences."""
    d = os.path.join(sources, "faa-nasr")
    if not os.path.exists(os.path.join(d, "APT_RWY.csv")):
        return None
    diffs = []
    for r in csv.DictReader(open(os.path.join(d, "APT_RWY.csv"))):
        if r.get("ARPT_ID") == "FRR" and r.get("RWY_ID") == FAA_RWY["id"]:
            if int(r["RWY_LEN"]) != FAA_RWY["length_ft"] or int(r["RWY_WIDTH"]) != FAA_RWY["width_ft"]:
                diffs.append(("dims", r["RWY_LEN"], r["RWY_WIDTH"]))
            if r["SURFACE_TYPE_CODE"] != FAA_RWY["surface"]:
                diffs.append(("surface", r["SURFACE_TYPE_CODE"]))
    for r in csv.DictReader(open(os.path.join(d, "APT_RWY_END.csv"))):
        if r.get("ARPT_ID") == "FRR" and r.get("RWY_ID") == FAA_RWY["id"]:
            e = FAA_RWY["ends"][r["RWY_END_ID"]]
            if abs(float(r["LAT_DECIMAL"]) - e["lat"]) > 1e-7 or abs(float(r["LONG_DECIMAL"]) - e["lon"]) > 1e-7:
                diffs.append(("end", r["RWY_END_ID"], r["LAT_DECIMAL"], r["LONG_DECIMAL"]))
            if r["RWY_MARKING_TYPE_CODE"] != e["marking"]:
                diffs.append(("marking", r["RWY_END_ID"], r["RWY_MARKING_TYPE_CODE"]))
            if r.get("DISPLACED_THR_LEN"):
                diffs.append(("displaced", r["RWY_END_ID"], r["DISPLACED_THR_LEN"]))
    return diffs


def build(data):
    with open(os.path.join(data, "routes", "airport.json")) as fh:
        rw = json.load(fh)
    assert rw["osm_way"] == OSM_RUNWAY_WAY, rw["osm_way"]
    W, E = tuple(rw["west_end"]), tuple(rw["east_end"])
    fr = Frame(W, E)
    t10 = fr.local(C.enu(FAA_RWY["ends"]["10"]["lat"], FAA_RWY["ends"]["10"]["lon"]))
    t28 = fr.local(C.enu(FAA_RWY["ends"]["28"]["lat"], FAA_RWY["ends"]["28"]["lon"]))
    a10, a28 = t10[0], t28[0]
    half = FAA_RWY["width_ft"] * FT / 2
    runway = box(a10, -half, a28, half)
    # --- markings (feet from each threshold, converted to the runway frame)
    white = []
    ends = {"10": (a10, +1, "BSC"), "28": (a28, -1, "NPI")}
    cl_start = {}
    for num, (athr, d, kind) in ends.items():
        # x (ft) to the approaching pilot's right, y (ft) from the threshold into the runway -> (a, c) metres
        to_frame = lambda g, athr=athr, d=d: affinity.affine_transform(g, [0, d * FT, -d * FT, 0, athr, 0])
        y = 20.0
        if kind == "NPI":
            for x0 in (5.75, 17.25, 28.75):
                for s in (1, -1):
                    xs = sorted((s * x0, s * (x0 + 5.75)))
                    white.append(to_frame(box(xs[0], y, xs[1], y + 150)))
            y += 150 + 40
        white.append(to_frame(affinity.translate(designator(num), 0, y)))
        cl_start[num] = y + 60 + 40
    L = (a28 - a10) / FT - cl_start["10"] - cl_start["28"]
    stripes = centreline_stripes(L, (a28 - a10) / FT / 2 - cl_start["10"])
    hw = CENTRE_W / 2
    for s, n in stripes:
        a = a10 + (cl_start["10"] + s) * FT
        white.append(box(a, -hw, a + n * FT, hw))
    white = unary_union(white).intersection(runway)
    # --- taxiways, apron, helipads
    osm = load_osm(data)
    twy_lines = [LineString([fr.local(p) for p in pts]) for _id, t, pts in osm if t["aeroway"] == "taxiway"]
    aprons = [Polygon([fr.local(p) for p in pts]).buffer(0) for _id, t, pts in osm
              if t["aeroway"] == "apron" and len(pts) >= 4]
    twy = unary_union([ln.buffer(TAXIWAY_W / 2, cap_style="round", join_style="round") for ln in twy_lines])
    taxi = unary_union([twy] + aprons).difference(runway)
    yellow = unary_union([ln.buffer(TAXI_LINE_W / 2, cap_style="flat") for ln in twy_lines]).difference(
        runway.buffer(0.3)).intersection(taxi)
    site_r = max(math.dist(fr.world(*p), fr.world((a10 + a28) / 2, 0)) for p in taxi.envelope.exterior.coords) + 60
    mid = fr.world((a10 + a28) / 2, 0)
    sites = [{"id": "FRR", "name": "Front Royal-Warren County Airport (FAA FRR)", "center": [round(mid[0], 1), round(mid[1], 1)],
              "radius": round(site_r, 1),
              "parts": {"runway": mesh(runway, fr), "taxi": mesh(taxi, fr), "white": mesh(white, fr), "yellow": mesh(yellow, fr)}}]
    for _id, t, pts in osm:
        if t["aeroway"] != "helipad" or len(pts) < 4:
            continue
        hf = Frame(pts[0], (pts[0][0] + 1, pts[0][1]))     # axis-aligned frame at the pad
        pad = Polygon([hf.local(p) for p in pts]).buffer(0)
        c = pad.centroid
        ce, cn = hf.world(c.x, c.y)
        sites.append({"id": "helipad-%d" % _id, "name": "helipad (OpenStreetMap way %d)" % _id,
                      "center": [round(ce, 1), round(cn, 1)], "radius": round(math.sqrt(pad.area) + 30, 1),
                      "parts": {"pad": mesh(pad, hf, grid=4.0)}})
    lat_off = {k: round(v[1], 2) for k, v in (("10", t10), ("28", t28))}
    doc = {
        "format": "county-sim/airport-surfaces@1",
        "runway": {
            "airport": "Front Royal-Warren County Airport (FAA FRR, ICAO KFRR)", "id": FAA_RWY["id"],
            "length_m": round((a28 - a10), 2), "width_m": round(2 * half, 2),
            "length_ft": FAA_RWY["length_ft"], "width_ft": FAA_RWY["width_ft"], "surface": FAA_RWY["surface"],
            "centreline": {"west_end": list(W), "east_end": list(E), "source": "OpenStreetMap way %d (routes/airport.json)" % OSM_RUNWAY_WAY},
            "thresholds_a_m": {"10": round(a10, 2), "28": round(a28, 2)},
            "faa_end_offset_from_osm_centreline_m": lat_off,
            "markings": {"10": "BSC (visual): designator, centreline", "28": "NPI (non-precision): threshold stripes, designator, centreline",
                         "centreline_stripes": len(stripes), "centreline_width_m": round(CENTRE_W, 3),
                         "stripe_lengths_ft": sorted({round(n, 1) for _s, n in stripes})},
            "taxiway_width_m": round(TAXIWAY_W, 2),
            "sources": ["FAA NASR 28-day subscription effective %s (APT_RWY / APT_RWY_END, FRR)" % FAA_RWY["nasr_effective"],
                        "FAA AC 150/5340-1M Chg 1, Standards for Airport Markings (Figures A-2, A-3, A-6; Tables 2-1, 2-2)",
                        "FAA AC 150/5300-13B taxiway width (TDG 1A/1B, 25 ft) as a default",
                        "OpenStreetMap aeroway=runway / taxiway / apron / helipad (ODbL)"],
        },
        "sites": sites,
    }
    return doc


def main():
    data = C.DATA
    check = "--check" in sys.argv
    sources = C.env_path("COUNTY_SIM_SOURCES", os.path.join(data, "sources"))
    diffs = nasr_check(sources)
    if diffs is None:
        print("FAA NASR CSVs not found; using the cited FAA_RWY numbers")
    elif diffs:
        sys.exit("FAA NASR differs from FAA_RWY: %r" % diffs)
    else:
        print("FAA NASR matches FAA_RWY")
    doc = build(data)
    r = doc["runway"]
    print(json.dumps({k: r[k] for k in ("length_m", "width_m", "thresholds_a_m", "faa_end_offset_from_osm_centreline_m", "markings")}))
    for s in doc["sites"]:
        print(s["id"], {k: (len(p["v"]) // 2, len(p["i"]) // 3) for k, p in s["parts"].items()})
    if check:
        return
    out = os.path.join(data, "routes", "airport-surfaces.json")
    C.write_json(out, doc)
    print("wrote", out, os.path.getsize(out), "bytes", hashlib.sha256(open(out, "rb").read()).hexdigest()[:10])


if __name__ == "__main__":
    main()
