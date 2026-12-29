"""Count flora trees inside the aeroway clear zones (build/aeroway_clear.py) for one flora tile dir.

    .venv/bin/python tools/aeroway_tree_count.py <data>/tiles/v6/flora [out.json]

Reports per runway zone, the union of hard zones (runways, taxiways, aprons, helipads), the runway pavement itself
(centreline buffered 12 m) and aerodrome infield totals. Target after the fix: 0 in every runway zone.
"""
import json
import math
import os
import sys

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "build"))
import aeroway_clear as A  # noqa: E402
import common as C  # noqa: E402

REC = np.dtype([("x", "<u2"), ("y", "<u2"), ("g", "<i2"), ("h4", "u1"), ("cr", "u1"), ("sp", "u1"), ("fl", "u1"),
                ("prop", "<u2")])


def main():
    import shapely
    from pyproj import Transformer
    root = sys.argv[1]
    inv = Transformer.from_crs("EPSG:4326", "EPSG:5070", always_xy=True)
    from shapely.ops import transform as stransform
    area = stransform(lambda x, y, z=None: inv.transform(x, y), C.county_polygon()).buffer(1500)   # as trees.py
    z = A.zones(inv.transform, area=area)
    allz = shapely.unary_union([z["hard"], z["infield"]])
    minx, miny, maxx, maxy = allz.bounds
    fwd = Transformer.from_crs("EPSG:5070", "EPSG:4326", always_xy=True)
    lo0, la0 = fwd.transform(minx, miny)
    lo1, la1 = fwd.transform(maxx, maxy)
    lo2, la2 = fwd.transform(minx, maxy)
    lo3, la3 = fwd.transform(maxx, miny)
    lat_lo, lat_hi = min(la0, la1, la2, la3), max(la0, la1, la2, la3)
    lng_lo, lng_hi = min(lo0, lo1, lo2, lo3), max(lo0, lo1, lo2, lo3)
    Z = 15
    x0, y1 = C.latlng_to_tile(lat_lo, lng_lo, Z)
    x1, y0 = C.latlng_to_tile(lat_hi, lng_hi, Z)
    xs, ys, hs = [], [], []
    for X in range(x0, x1 + 1):
        for Y in range(y0, y1 + 1):
            p = os.path.join(root, str(Z), str(X), f"{Y}.bin")
            if not os.path.exists(p):
                continue
            r = np.fromfile(p, REC)
            fx = X + r["x"] / 65536.0
            fy = Y + r["y"] / 65536.0
            lng = fx / 2 ** Z * 360.0 - 180.0
            lat = np.degrees(np.arctan(np.sinh(math.pi * (1 - 2 * fy / 2 ** Z))))
            ex, ey = inv.transform(lng, lat)
            xs.append(ex)
            ys.append(ey)
            hs.append(r["h4"] / 4.0)
    xs = np.concatenate(xs) if xs else np.zeros(0)
    ys = np.concatenate(ys) if ys else np.zeros(0)
    out = {"flora_dir": root, "trees_in_bbox": int(len(xs)), "features": z["features"], "runways": []}
    for label, g, line in z["runways"]:
        pave = line.buffer(12, cap_style="flat")
        out["runways"].append({"runway": label, "zone_m2": round(g.area), "trees_in_zone": int(shapely.contains_xy(g, xs, ys).sum()),
                               "trees_on_pavement": int(shapely.contains_xy(pave, xs, ys).sum())})
    out["trees_in_hard_zones"] = int(shapely.contains_xy(z["hard"], xs, ys).sum()) if not z["hard"].is_empty else 0
    out["trees_in_aerodrome_infield"] = int(shapely.contains_xy(z["infield"], xs, ys).sum()) if not z["infield"].is_empty else 0
    s = json.dumps(out, indent=1)
    print(s)
    if len(sys.argv) > 2:
        open(sys.argv[2], "w").write(s)


if __name__ == "__main__":
    main()
