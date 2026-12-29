"""Cut the terrain tiles along the lower road of each grade separation (build/gradesep.py writes grade-cuts.json).

    COUNTY_SIM_DATA=<data> .venv/bin/python build/terrain_cuts.py

The bare-earth DEM (10 m in most of the county) smooths an underpass away, or keeps the upper road's fill across
it, so the lower road would climb into the deck. Each cut is a centreline with a target height per point and a
half-width: samples within half-width + 3/4 of the tile's sample spacing are lowered to the target (never raised);
beyond that a 1:1 side slope blends back into the natural ground. Run after build/terrain.py (or on a hardlinked
copy of the previous version's terrain: every changed tile is replaced atomically, never written in place).
Zooms 14-17 (sample spacing 30 m down to 4 m); coarser levels are seen only from far away.
"""
import json
import os
import sys
import time

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C  # noqa: E402
import terrain as T  # noqa: E402

ZOOMS = (14, 15, 16, 17)


def tile_enu(z, x, y):
    LAT, LNG = T.grid_latlng(z, x, y)
    E = (LNG - C.REF[1]) * C.K * C.COS_REF
    N = (LAT - C.REF[0]) * C.K
    return E, N


def carve(h, E, N, cut, spacing):
    c = np.asarray(cut["c"], dtype=float).reshape(-1, 2)
    th = np.asarray(cut["h"], dtype=float)
    inner = cut["hw"] + 0.75 * spacing
    best_d = np.full(h.shape, np.inf)
    best_t = np.zeros(h.shape)
    for k in range(len(c) - 1):
        ax, ay = c[k]
        dx, dy = c[k + 1] - c[k]
        L2 = dx * dx + dy * dy or 1.0
        u = np.clip(((E - ax) * dx + (N - ay) * dy) / L2, 0, 1)
        d = np.hypot(E - ax - dx * u, N - ay - dy * u)
        t = th[k] + (th[k + 1] - th[k]) * u
        m = d < best_d
        best_d = np.where(m, d, best_d)
        best_t = np.where(m, t, best_t)
    lim = np.where(best_d <= inner, best_t, best_t + (best_d - inner))     # floor, then 1:1 side slopes
    # never lower a sample more than the cut is deep (coarse samples beside the road sit on the hillside)
    lim = np.maximum(lim, h - (float(cut.get("depth", 0)) + 0.5))
    return np.minimum(h, lim)


def main():
    t0 = time.time()
    cuts = json.load(open(os.path.join(C.DATA, "grade-cuts.json")))["cuts"]
    root = os.path.join(C.TILES, "terrain")
    changed = {}
    lowered_max = 0.0
    for z in ZOOMS:
        zdir = os.path.join(root, str(z))
        if not os.path.isdir(zdir):
            continue
        todo = {}
        for i, cut in enumerate(cuts):
            c = np.asarray(cut["c"], dtype=float).reshape(-1, 2)
            depth = float(cut.get("depth", 5.0))
            pad = cut["hw"] + 40 + depth
            e0, n0 = c.min(axis=0) - pad
            e1, n1 = c.max(axis=0) + pad
            la0, lo0 = C.from_enu(e0, n0)
            la1, lo1 = C.from_enu(e1, n1)
            for x, y in C.tiles_in_bbox(z, lo0, la0, lo1, la1):
                todo.setdefault((x, y), []).append(i)
        for (x, y), idx in todo.items():
            p = os.path.join(zdir, str(x), f"{y}.bin")
            if not os.path.exists(p):
                continue
            with open(p, "rb") as fh:
                h0 = T.decode(fh.read())
            E, N = tile_enu(z, x, y)
            spacing = float(abs(E[0, 1] - E[0, 0]))
            h = h0.astype("float64")
            for i in idx:
                h = carve(h, E, N, cuts[i], spacing)
            diff = float((h0 - h).max())
            if diff > 0.05:
                C.write_bytes(p, T.encode(h))
                changed[z] = changed.get(z, 0) + 1
                lowered_max = max(lowered_max, diff)
    info = {"cuts": len(cuts), "tiles_changed": changed, "max_lowered_m": round(lowered_max, 2), "seconds": round(time.time() - t0, 1)}
    C.write_json(os.path.join(C.DATA, "terrain-cuts-build.json"), info)
    print(info)


if __name__ == "__main__":
    main()
