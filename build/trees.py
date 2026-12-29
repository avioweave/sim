"""Procedural tree PTiles ('flora' z15) from openly licensed data only.

Where trees stand
  USFS / MRLC NLCD Tree Canopy Cover 2021 (30 m, public domain): expected trees per 30 m cell grow with canopy %.
  OpenStreetMap natural=tree / tree_row (ODbL): mapped trees and rows; natural=wood / landuse=forest (ODbL) lift
  canopy where the raster has none; leaf_type hints evergreen/deciduous.
  Trees never stand inside Overture building footprints (ODbL / CDLA-Permissive-2.0); roads are kept clear in the
  client (as before). Runways (+ ~75 m each side, ~300 m past each end), taxiways, aprons, helipads and the
  aerodrome's non-wooded infield are kept clear from OSM aeroway=* and FAA runway outlines (build/aeroway_clear.py,
  FAA AC 150/5300-13B object free areas, approximated). Beyond FRR's runway ends, trees taller than the AC 150/5300-13B
  Table 3-2 approach surface (20:1) are topped under it or cut (build/aeroway_clear.py approach_filter).
Which species
  USDA NASS Cropland Data Layer 2024 (public domain; NLCD forest classes deciduous / evergreen / mixed, developed,
  pasture), USGS 3DEP terrain (elevation, slope, aspect, topographic position), USGS NHD flowlines (river corridors),
  FIA basal-area weights (build/trees_data/trees_fia.json) and the habitat rules in trees_species.py.

Record (12 bytes, little endian), one per tree, sorted by y then x inside a z15 tile:
  u16 x, u16 y        position inside the tile (0..65535 west->east, north->south)
  i16 ground_dm       ground height, absolute decimetres (3DEP)
  u8  h4              tree height in 0.25 m
  u8  crown_dm        crown radius in 0.1 m
  u8  species         species id (web/js/trees/species.json)
  u8  flags           1 planted, 2 near a home, 4 OSM-mapped tree, 8 in town, 16 river corridor, 32 dry ridge
  u16 prop            property id near a home (Overture building index + 1), 0 = none

    COUNTY_SIM_DATA=<scratch> .venv/bin/python build/trees.py
"""
import gzip
import json
import math
import os
import sys
import time

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C  # noqa: E402
import trees_species as TS  # noqa: E402
import aeroway_clear as AC  # noqa: E402

Z = 15
CAP = 4000
REC = np.dtype([("x", "<u2"), ("y", "<u2"), ("g", "<i2"), ("h4", "u1"), ("cr", "u1"), ("sp", "u1"), ("fl", "u1"),
                ("prop", "<u2")])
SOURCES = C.env_path("COUNTY_SIM_SOURCES", os.path.join(C.DATA, "sources"))
TREES_PER_FULL_CELL = 4.5          # expected trees in a 30 m cell at 100 % canopy (before the tile cap)
FORM_CROWN = {"oak": 0.42, "maple": 0.34, "excurrent": 0.2, "hickory": 0.26, "open": 0.32, "sycamore": 0.38,
              "understory": 0.55, "vase": 0.45, "pine_whorl": 0.22, "pine_scrub": 0.26, "spruce": 0.2, "columnar": 0.14,
              "pear": 0.3, "multi": 0.5}
F_PLANTED, F_HOME, F_OSM, F_TOWN, F_RIVER, F_RIDGE = 1, 2, 4, 8, 16, 32


def hash_u(*a):
    """Deterministic uniform in [0, 1) from integers (vectorised)."""
    h = np.uint64(1469598103934665603)
    for v in a:
        h = (h ^ np.asarray(v).astype(np.uint64)) * np.uint64(1099511628211)
        h ^= h >> np.uint64(29)
    return (h & np.uint64(0xFFFFFF)).astype(np.float64) / float(0x1000000)


def load_tif(path):
    from PIL import Image
    return np.array(Image.open(path))


def grids():
    meta = json.load(open(os.path.join(SOURCES, "nlcd-tcc", "tcc_2021_warren_alb30.json")))
    tcc = load_tif(os.path.join(SOURCES, "nlcd-tcc", "tcc_2021_warren_alb30.tif")).astype(np.int16)
    tcc[tcc > 100] = 0
    rows, cols = tcc.shape
    x0, y0 = meta["x0"], meta["y0_top"]
    cdl = load_tif(os.path.join(SOURCES, "usda-cdl", "CDL_2024_51187.tif"))
    land = np.zeros_like(tcc, dtype=np.uint8)
    # CDL county raster: origin (1506105, 1922265), same 30 m grid (offset 70 cells each way)
    oc, orr = (1506105 - x0) // 30, (y0 - 1922265) // 30
    land[orr:orr + cdl.shape[0], oc:oc + cdl.shape[1]] = cdl
    return tcc, land, x0, y0, rows, cols


def main():
    t0 = time.time()
    from pyproj import Transformer
    import shapely
    from shapely.geometry import shape, Point
    from scipy import ndimage
    tcc, land, x0, y0, rows, cols = grids()
    fwd = Transformer.from_crs("EPSG:5070", "EPSG:4326", always_xy=True)
    inv = Transformer.from_crs("EPSG:4326", "EPSG:5070", always_xy=True)
    cx = x0 + 15 + 30 * np.arange(cols)
    cy = y0 - 15 - 30 * np.arange(rows)
    GX, GY = np.meshgrid(cx, cy)
    glng, glat = fwd.transform(GX, GY)
    surf = C.Surface(use_1m=False)
    elev = surf.sample(glat, glng).astype(np.float32)
    # slope / aspect from the 30 m grid; TPI = height above the ~330 m neighbourhood mean
    dzdx = np.gradient(elev, axis=1) / 30.0
    dzdy = -np.gradient(elev, axis=0) / 30.0
    slope = np.degrees(np.arctan(np.hypot(dzdx, dzdy)))
    aspect = (np.degrees(np.arctan2(-dzdx, -dzdy)) + 360) % 360      # downslope compass direction
    tpi = elev - ndimage.uniform_filter(elev, size=11, mode="nearest")
    print("grids", rows, cols, round(time.time() - t0, 1), "s")

    # county + 1.5 km
    poly = C.county_polygon()
    from shapely.ops import transform as stransform
    pa = stransform(lambda x, y, z=None: inv.transform(x, y), poly).buffer(1500)
    inside = shapely.contains_xy(pa, GX, GY)

    # NHD river corridors: perennial streams, artificial paths (river centrelines), NHD areas (river polygons)
    river = np.zeros((rows, cols), bool)

    def mark_line(coords, step=10.0):
        xs, ys = inv.transform([c[0] for c in coords], [c[1] for c in coords])
        for i in range(len(xs) - 1):
            L = math.hypot(xs[i + 1] - xs[i], ys[i + 1] - ys[i])
            k = max(1, int(L / step))
            t = np.linspace(0, 1, k + 1)
            px = xs[i] + (xs[i + 1] - xs[i]) * t
            py = ys[i] + (ys[i + 1] - ys[i]) * t
            c = ((px - x0) // 30).astype(int)
            r = ((y0 - py) // 30).astype(int)
            ok = (c >= 0) & (c < cols) & (r >= 0) & (r < rows)
            river[r[ok], c[ok]] = True

    nhd = C.load_geojson("nhd-flowlines")
    n_fl = 0
    for f in nhd["features"]:
        fc = f["properties"].get("fcode")
        if fc not in (46006, 55800, 33600, 46000):
            continue
        g = f["geometry"]
        for part in ([g["coordinates"]] if g["type"] == "LineString" else g["coordinates"]):
            mark_line(part)
        n_fl += 1
    for f in C.load_geojson("nhd-areas")["features"]:
        g = shape(f["geometry"])
        for ring in (getattr(g, "geoms", [g])):
            mark_line(list(ring.exterior.coords))
    stream_m = ndimage.distance_transform_edt(~river) * 30.0
    print("nhd flowlines", n_fl, round(time.time() - t0, 1), "s")

    # OSM vegetation and land use
    osm = json.load(gzip.open(os.path.join(SOURCES, "osm-trees", "overpass-trees.json.gz"), "rt"))
    wood = np.zeros((rows, cols), bool)
    needle = np.zeros((rows, cols), bool)
    resid = np.zeros((rows, cols), bool)
    osm_trees = []          # (lng, lat, species key or None, leaf_type)
    osm_rows = 0
    latin = {s["latin"].lower(): s["key"] for s in TS.SPECIES}
    genus = {}
    for s in TS.SPECIES:
        genus.setdefault(s["latin"].split()[0].lower(), []).append(s["key"])

    def poly_mask(geom_pts, mask):
        if len(geom_pts) < 4:
            return
        xs, ys = inv.transform([p["lon"] for p in geom_pts], [p["lat"] for p in geom_pts])
        pg = shapely.Polygon(list(zip(xs, ys)))
        if not pg.is_valid:
            pg = pg.buffer(0)
        bx0, by0, bx1, by1 = pg.bounds
        c0, c1 = max(0, int((bx0 - x0) // 30)), min(cols - 1, int((bx1 - x0) // 30))
        r0, r1 = max(0, int((y0 - by1) // 30)), min(rows - 1, int((y0 - by0) // 30))
        if c1 < c0 or r1 < r0:
            return
        sub = shapely.contains_xy(pg, GX[r0:r1 + 1, c0:c1 + 1], GY[r0:r1 + 1, c0:c1 + 1])
        mask[r0:r1 + 1, c0:c1 + 1] |= sub

    for el in osm["elements"]:
        t = el.get("tags", {})
        nat, lu = t.get("natural"), t.get("landuse")
        if el["type"] == "node" and nat == "tree":
            sp = latin.get((t.get("species") or "").lower())
            if not sp and t.get("genus"):
                cand = genus.get(t["genus"].lower())
                sp = cand[int(el["id"]) % len(cand)] if cand else None
            osm_trees.append((el["lon"], el["lat"], sp, t.get("leaf_type")))
        elif el["type"] == "way" and nat == "tree_row" and el.get("geometry"):
            g = el["geometry"]
            xs, ys = inv.transform([p["lon"] for p in g], [p["lat"] for p in g])
            for i in range(len(xs) - 1):
                L = math.hypot(xs[i + 1] - xs[i], ys[i + 1] - ys[i])
                for k in range(int(L // 9) + 1):
                    tx = xs[i] + (xs[i + 1] - xs[i]) * (k * 9 / max(L, 1e-6))
                    ty = ys[i] + (ys[i + 1] - ys[i]) * (k * 9 / max(L, 1e-6))
                    lo, la = fwd.transform(tx, ty)
                    osm_trees.append((lo, la, None, t.get("leaf_type")))
                    osm_rows += 1
        elif el["type"] == "way" and el.get("geometry"):
            if nat == "wood" or lu == "forest":
                poly_mask(el["geometry"], wood)
                if t.get("leaf_type") == "needleleaved":
                    poly_mask(el["geometry"], needle)
            elif lu == "residential":
                poly_mask(el["geometry"], resid)
    print("osm trees", len(osm_trees), "(rows", osm_rows, ") wood cells", int(wood.sum()), "residential cells",
          int(resid.sum()), round(time.time() - t0, 1), "s")

    # canopy: NLCD TCC, lifted inside OSM woods where the raster is thin
    canopy = tcc.astype(np.float32)
    canopy = np.where(wood & (canopy < 50), 50, canopy)
    canopy[~inside] = 0
    land = np.where(needle & (land == 141), 143, land)

    # Overture buildings: exclusion + homes
    bld = json.load(gzip.open(os.path.join(SOURCES, "overture", "buildings.geojson.gz"), "rt"))
    geoms, homes = [], []
    for f in bld["features"]:
        try:
            g = shape(f["geometry"])
        except Exception:
            continue
        g = stransform(lambda x, y, z=None: inv.transform(x, y), g)
        geoms.append(g)
        homes.append(45 <= g.area <= 450)
    homes = np.array(homes)
    btree = shapely.STRtree(geoms)
    bcount = np.zeros((rows, cols), np.int32)
    cents = shapely.centroid(np.array(geoms, dtype=object))
    bxs, bys = shapely.get_x(cents), shapely.get_y(cents)
    bc = ((bxs - x0) // 30).astype(int)
    br = ((y0 - bys) // 30).astype(int)
    ok = (bc >= 0) & (bc < cols) & (br >= 0) & (br < rows)
    np.add.at(bcount, (br[ok], bc[ok]), 1)
    town = ndimage.uniform_filter(bcount.astype(np.float32), size=7) * 49 >= 25     # >= 25 buildings in ~210 m
    print("buildings", len(geoms), "homes", int(homes.sum()), round(time.time() - t0, 1), "s")

    # ---- generate candidate trees per cell
    rr, cc = np.nonzero(canopy > 0)
    p = canopy[rr, cc] / 100.0
    cell_id = rr.astype(np.int64) * cols + cc
    lam = p * TREES_PER_FULL_CELL
    n = np.floor(lam + hash_u(cell_id, 7)).astype(np.int64)
    n = np.minimum(n, 8)
    idx = np.repeat(np.arange(len(rr)), n)
    k = np.concatenate([np.arange(m) for m in n]) if len(n) else np.zeros(0, np.int64)
    cid = cell_id[idx]
    jx = hash_u(cid, k, 11)
    jy = hash_u(cid, k, 13)
    tx = x0 + 30 * cc[idx] + 30 * jx
    ty = y0 - 30 * rr[idx] - 30 * jy
    src_osm = np.zeros(len(tx), bool)
    osm_sp = np.full(len(tx), -1, np.int16)
    if osm_trees:
        ox, oy = inv.transform([t[0] for t in osm_trees], [t[1] for t in osm_trees])
        tx = np.concatenate([tx, ox])
        ty = np.concatenate([ty, oy])
        src_osm = np.concatenate([src_osm, np.ones(len(ox), bool)])
        osm_sp = np.concatenate([osm_sp, np.array([TS.ID[t[2]] if t[2] else -1 for t in osm_trees], np.int16)])
        oid = 900000000 + np.arange(len(ox))
        cid = np.concatenate([cid, oid])
        k = np.concatenate([k, np.zeros(len(ox), np.int64)])
    N = len(tx)
    print("candidates", N, round(time.time() - t0, 1), "s")

    # drop trees inside buildings (with a 1.5 m margin); find the nearest home within 30 m
    pts = shapely.points(tx, ty)
    hit = btree.query(pts, predicate="dwithin", distance=1.5)
    inb = np.zeros(N, bool)
    inb[hit[0]] = True
    near_i, near_b = btree.query_nearest(pts, max_distance=30, return_distance=False, all_matches=False)
    prop = np.zeros(N, np.int64)
    m = homes[near_b]
    prop[near_i[m]] = near_b[m] + 1
    keep = ~inb
    tx, ty, cid, k, src_osm, osm_sp, prop = tx[keep], ty[keep], cid[keep], k[keep], src_osm[keep], osm_sp[keep], prop[keep]
    N = len(tx)
    r_ = np.clip(((y0 - ty) // 30).astype(int), 0, rows - 1)
    c_ = np.clip(((tx - x0) // 30).astype(int), 0, cols - 1)
    print("after building exclusion", N, round(time.time() - t0, 1), "s")

    # airports: no trees on or near runways, taxiways, aprons and helipads, nor on the aerodrome's grass infield
    # (real NLCD / OSM woodland inside the boundary stays, outside the runway zones); see build/aeroway_clear.py
    az = AC.zones(inv.transform, area=pa)
    woodland = np.isin(land[r_, c_], AC.WOOD_CLASSES) | wood[r_, c_]
    drop = AC.clear_mask(az, tx, ty, woodland=woodland, osm_mapped=src_osm)
    keep = ~drop
    tx, ty, cid, k, src_osm, osm_sp, prop = tx[keep], ty[keep], cid[keep], k[keep], src_osm[keep], osm_sp[keep], prop[keep]
    r_, c_ = r_[keep], c_[keep]
    n_aero = int(drop.sum())
    N = len(tx)
    print("after aeroway clearing", N, "dropped", n_aero, az["features"], round(time.time() - t0, 1), "s")

    # ---- species by context (cached weights per discrete context)
    e_ = elev[r_, c_]
    s_ = slope[r_, c_]
    a_ = aspect[r_, c_]
    tp = tpi[r_, c_]
    st = stream_m[r_, c_]
    ld = land[r_, c_]
    home = prop > 0
    intown = town[r_, c_] | resid[r_, c_]
    edge = canopy[r_, c_] < 60
    band = np.where(e_ < 305, 0, np.where(e_ < 610, 1, 2))
    sw = (a_ >= 157.5) & (a_ <= 292.5)
    hydric = (st < 40) & (s_ < 12)
    xeric = ~hydric & ((tp > 15) | (sw & (s_ > 15) & (tp > -5)))
    moist = np.where(hydric, 2, np.where(xeric, 0, 1))
    cove = (moist == 1) & (tp < -8)
    river_c = (st < 40) & (s_ < 15)
    landk = np.where(np.isin(ld, [141, 142, 143, 190, 70]), ld, np.where(np.isin(ld, [121, 122, 123, 124]), 121, 0))
    ctx = (landk.astype(np.int64) * 1000000 + band * 100000 + moist * 10000 + cove * 1000 + river_c * 100 +
           home * 10 + (intown & home) * 1 + edge * 1000000000)
    sp = np.zeros(N, np.uint8)
    u = hash_u(cid, k, 17)
    BAND = ["low", "mid", "high"]
    MOIST = ["xeric", "mesic", "hydric"]
    keys = sorted(TS.ID)
    for cv in np.unique(ctx):
        sel = ctx == cv
        i0 = int(np.argmax(sel))
        w = TS.weights(int(landk[i0]) or 176, float(e_[i0]), float(s_[i0]), float(a_[i0]), float(tp[i0]),
                       float(st[i0]), bool(home[i0]), in_town=bool(intown[i0]), forest_edge=bool(edge[i0]))
        # use the context's discrete classes, not the first tree's raw values, where they matter
        if not home[i0] and not river_c[i0] and landk[i0] in (141, 142, 143, 190, 121):
            ss = TS.softwood_share(int(landk[i0]))
            w = {}
            TS._mix(w, TS.strata_weights(BAND[band[i0]], MOIST[moist[i0]], "hard"), 1 - ss)
            TS._mix(w, TS.strata_weights(BAND[band[i0]], MOIST[moist[i0]], "soft"), ss)
            if cove[i0]:
                for kk, f in (("tulip_poplar", 1.8), ("sugar_maple", 1.6), ("beech", 1.6), ("hemlock", 2.5)):
                    if kk in w:
                        w[kk] *= f
            TS._mix(w, TS.UNDERSTORY, 0.12 if edge[i0] else 0.04)
            w = TS._norm(w)
        ks = [kk for kk in keys if kk in w]
        cum = np.cumsum([w[kk] for kk in ks])
        cum /= cum[-1]
        pick = np.searchsorted(cum, u[sel], side="right").clip(0, len(ks) - 1)
        sp[sel] = np.array([TS.ID[kk] for kk in ks], np.uint8)[pick]
    sp = np.where(osm_sp >= 0, osm_sp, sp).astype(np.uint8)
    print("species assigned", round(time.time() - t0, 1), "s")

    # ---- size
    spec = {s["id"]: s for s in TS.SPECIES}
    hmin = np.zeros(256, np.float32)
    hmax = np.zeros(256, np.float32)
    crf = np.zeros(256, np.float32)
    planted = np.zeros(256, bool)
    for s in TS.SPECIES:
        hmin[s["id"]], hmax[s["id"]] = s["height_m"]
        crf[s["id"]] = FORM_CROWN[s["form"]]
        planted[s["id"]] = s["planted"]
    uh = hash_u(cid, k, 19)
    h = hmin[sp] + (hmax[sp] - hmin[sp]) * (0.25 + 0.75 * uh) ** 0.8
    h *= np.where(xeric & (band >= 1), 0.78, 1.0) * np.where(home, 0.85, 1.0)
    cr = h * crf[sp] * (0.8 + 0.4 * hash_u(cid, k, 23))
    # closed canopy: trees drawn from a 30 m cell share its canopy area, so widen crowns toward that share
    # (sqrt(900 m2 / (trees per full cell * pi)) ~ 8 m), never beyond 0.6 x height; yards keep their own size
    fill = math.sqrt(900.0 / (TREES_PER_FULL_CELL * math.pi)) * (0.75 + 0.5 * hash_u(cid, k, 31))
    cr = np.where(home | src_osm, cr, np.minimum(np.maximum(cr, fill), h * 0.6))
    fl = (planted[sp] * F_PLANTED | home * F_HOME | src_osm * F_OSM | (intown & home) * F_TOWN |
          river_c * F_RIVER | (xeric & (band >= 1)) * F_RIDGE).astype(np.uint8)
    lng, lat = fwd.transform(tx, ty)
    g = surf.sample(lat, lng)
    # ---- tile
    fx, fy = _tilef(lat, lng)
    tX, tY = np.floor(fx).astype(np.int64), np.floor(fy).astype(np.int64)
    out_root = os.path.join(C.TILES, "flora")
    tkey = tX * 100000 + tY
    order = np.argsort(tkey, kind="stable")
    tk_sorted = tkey[order]
    starts = np.flatnonzero(np.r_[True, tk_sorted[1:] != tk_sorted[:-1]])
    ends = np.r_[starts[1:], len(order)]
    total = kept = nbytes = 0
    counts = {}
    surfs = AC.approach_surfaces(inv.transform)
    appr = {"removed": {}, "capped": {}}
    for s0, s1 in zip(starts, ends):
        ii = order[s0:s1]
        X, Y = int(tX[ii[0]]), int(tY[ii[0]])
        total += len(ii)
        scale = 1.0
        if len(ii) > CAP:
            pri = hash_u(cid[ii], k[ii], 29) + (fl[ii] & (F_OSM | F_HOME) > 0) * 2.0
            scale = min(1.5, math.sqrt(len(ii) / CAP))
            ii = ii[np.argsort(-pri, kind="stable")[:CAP]]
        rec = np.zeros(len(ii), REC)
        rec["x"] = np.clip((fx[ii] - X) * 65536, 0, 65535).astype(np.uint16)
        rec["y"] = np.clip((fy[ii] - Y) * 65536, 0, 65535).astype(np.uint16)
        rec["g"] = np.clip(np.round(g[ii] * 10), -32768, 32767).astype(np.int16)
        rec["h4"] = np.clip(np.round(h[ii] * 4), 4, 255).astype(np.uint8)
        crs = np.where(fl[ii] & (F_OSM | F_HOME), cr[ii], cr[ii] * scale)
        rec["cr"] = np.clip(np.round(crs * 10), 5, 255).astype(np.uint8)
        rec["sp"] = sp[ii]
        rec["fl"] = fl[ii]
        rec["prop"] = np.clip(prop[ii], 0, 65535).astype(np.uint16)
        rec = np.sort(rec, order=["y", "x"])
        # runway approach surfaces: top or cut trees that stand above them (build/aeroway_clear.py), on the quantised
        # records so build/approach_clear.py on an older tile set gives the same bytes
        rec, st = AC.approach_filter(rec, X, Y, surfs, inv.transform, Z)
        for kk in ("removed", "capped"):
            for e_, v_ in st[kk].items():
                appr[kk][e_] = appr[kk].get(e_, 0) + v_
        b = rec.tobytes()
        C.write_bytes(os.path.join(out_root, str(Z), str(X), f"{Y}.bin"), b)
        kept += len(rec)
        nbytes += len(b)
        for s in np.unique(rec["sp"]):
            counts[spec[int(s)]["key"]] = counts.get(spec[int(s)]["key"], 0) + int((rec["sp"] == s).sum())
    info = {"format": "county-sim/flora@1", "record": "u16 x, u16 y, i16 ground_dm (absolute), u8 h (0.25 m), "
            "u8 crown_dm, u8 species, u8 flags, u16 prop", "z": Z, "tiles": len(starts), "bytes": nbytes,
            "trees_candidates": total, "trees_kept": kept, "cap_per_tile": CAP,
            "species_counts": dict(sorted(counts.items(), key=lambda kv: -kv[1])),
            "osm_trees": len(osm_trees), "osm_tree_row_points": osm_rows,
            "aeroway_cleared": n_aero, "aeroway_features": az["features"],
            "approach_surface": AC.APPROACH_SURFACE["source"], "approach_removed": appr["removed"],
            "approach_capped": appr["capped"],
            "sources": ["NLCD Tree Canopy Cover 2021 (USFS/MRLC, public domain)", "USDA NASS CDL 2024 (public domain)",
                        "USGS 3DEP DEM (public domain)", "USGS NHD (public domain)",
                        "USFS FIA DataMart (public domain)", "OpenStreetMap (ODbL 1.0)",
                        "Overture Maps buildings (ODbL 1.0 / CDLA-Permissive-2.0)"],
            "seconds": round(time.time() - t0, 1)}
    C.write_json(os.path.join(C.DATA, "flora-build.json"), info)
    print(json.dumps({k: v for k, v in info.items() if k != "species_counts"}))
    print("species", info["species_counts"])


def _tilef(lat, lng):
    nz = 2 ** Z
    s = np.sin(np.radians(lat))
    return (lng + 180.0) / 360.0 * nz, (0.5 - np.log((1 + s) / (1 - s)) / (4 * np.pi)) * nz


if __name__ == "__main__":
    main()
