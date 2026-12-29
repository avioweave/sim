"""Terrain PTiles: a 65 x 65 height grid per Web Mercator tile, built from USGS 3DEP DEMs.

Format (/t/v1/terrain/{z}/{x}/{y}.bin): 65*65 little-endian int16, decimetres NAVD88, row 0 = north edge,
column 0 = west edge. Samples are spaced evenly in latitude and longitude across the tile, so they are evenly spaced in
the local metre frame (the tile is an axis-aligned rectangle there). Neighbouring tiles share their edge samples.

Coverage: z8-z11 over the wide 1" DEM box (horizon); z12-z16 over the county + 2 km; z17 only over the downtown
1 m DEM window. The client subdivides past the deepest level by interpolating its parent.
"""
import os
import sys
import time

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C  # noqa: E402

WIDE = (-78.7447, 38.487, -77.7043, 39.2866)
Z_WIDE = range(8, 12)
Z_COUNTY = range(12, 17)
Z_FINE = 17


def county_buffer_tiles(z, buf_m=2000):
    from shapely.geometry import box
    from shapely.ops import transform
    from shapely.prepared import prep
    poly_m = transform(lambda x, y: C.enu(y, x), C.county_polygon()).buffer(buf_m)
    pb = prep(poly_m)
    minx, miny, maxx, maxy = poly_m.bounds
    la0, lo0 = C.from_enu(minx, miny)
    la1, lo1 = C.from_enu(maxx, maxy)
    out = []
    for x, y in C.tiles_in_bbox(z, lo0, la0, lo1, la1):
        e0, n0, e1, n1 = C.local_box(z, x, y)
        if pb.intersects(box(e0, n0, e1, n1)):
            out.append((x, y))
    return out


def fine_tiles(surface):
    f = surface.fine
    e0, n0 = f.e0 + 20, f.n0 + 20
    e1, n1 = f.e0 + (f.cols - 1) * f.step - 20, f.n0 + (f.rows - 1) * f.step - 20
    la0, lo0 = C.from_enu(e0, n0)
    la1, lo1 = C.from_enu(e1, n1)
    out = []
    for x, y in C.tiles_in_bbox(Z_FINE, lo0, la0, lo1, la1):
        te0, tn0, te1, tn1 = C.local_box(Z_FINE, x, y)
        if te0 >= e0 and te1 <= e1 and tn0 >= n0 and tn1 <= n1:   # fully inside the 1 m window
            out.append((x, y))
    return out, (lo0, la0, lo1, la1)


def grid_latlng(z, x, y, g=C.GRID):
    s, w, n, e = C.bounds(z, x, y)
    lats = np.linspace(n, s, g)
    lngs = np.linspace(w, e, g)
    LNG, LAT = np.meshgrid(lngs, lats)
    return LAT, LNG


def encode(h):
    return np.clip(np.round(h * 10), -32768, 32767).astype("<i2").tobytes()


def decode(b, g=C.GRID):
    return np.frombuffer(b, dtype="<i2").reshape(g, g).astype("float32") / 10.0


def build(out_root=None):
    t0 = time.time()
    out_root = out_root or os.path.join(C.TILES, "terrain")
    S = C.Surface(use_1m=True)
    S_coarse = C.Surface(use_1m=False)
    keys = []
    for z in Z_WIDE:
        keys += [(z, x, y) for x, y in C.tiles_in_bbox(z, *WIDE)]
    for z in Z_COUNTY:
        keys += [(z, x, y) for x, y in county_buffer_tiles(z)]
    fine, fine_box = fine_tiles(S)
    keys += [(Z_FINE, x, y) for x, y in fine]
    nbytes = 0
    per_z = {}
    hmin, hmax = 1e9, -1e9
    for z, x, y in keys:
        LAT, LNG = grid_latlng(z, x, y)
        # tiles coarser than z15 average the fine DEM away; only z>=15 use the 1 m window
        h = (S if z >= 15 else S_coarse).sample(LAT.ravel(), LNG.ravel()).reshape(LAT.shape)
        b = encode(h)
        C.write_bytes(os.path.join(out_root, str(z), str(x), f"{y}.bin"), b)
        nbytes += len(b)
        per_z[z] = per_z.get(z, 0) + 1
        hmin, hmax = min(hmin, float(h.min())), max(hmax, float(h.max()))
    info = {"tiles": len(keys), "bytes": nbytes, "per_zoom": per_z, "h_min_m": round(hmin, 1), "h_max_m": round(hmax, 1),
            "fine_box": fine_box, "seconds": round(time.time() - t0, 1)}
    print(info)
    return info


if __name__ == "__main__":
    build()
