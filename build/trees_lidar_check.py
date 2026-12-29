"""Check the flora trees against the USGS 3DEP lidar canopy (height and cover) for a few 1.5 km lidar tiles.

    .venv/bin/python build/trees_lidar_check.py [--client] <data dir with tiles/<v>/flora> out.json tile.laz [...]

--client applies what web/js/trees/forest.js draws on top of the tiles: the height tail compression (treeHeight) and
the gap fillers (addFillers: midpoint to the nearest neighbour within 22 m, 0.88-0.98 x the mean height, 0.8 x
the smaller crown; not for yard / OSM / planted trees).

Lidar (VA_NorthernShenandoah_2020_D20, EPSG:6346, public domain): 1 m canopy height model = max of non-noise returns
minus the mean ground (class 2) per cell, holes filled from the nearest ground cell. Per 30 m cell (the NLCD grid
size): lidar cover = share of 1 m cells with CHM >= 2 m, top height = 95th percentile CHM, tree tops = local maxima
>= 10 m in a 5 m window. Sim: the flora records in the same cells: trees/ha, record height (the rendered tree's
height: the geometry is normalised to 1 and scaled by it once), crown-disc cover (union of crown discs on the 1 m
grid; an upper bound for what the alpha-carded crowns cover on screen).
Report: medians over "forest" cells (lidar cover >= 60 %) and over all cells.
"""
import glob
import json
import math
import os
import struct
import sys

import laspy
import numpy as np
from pyproj import Transformer
from scipy import ndimage

Z = 15
REC = 12
T4326 = Transformer.from_crs(4326, 6346, always_xy=True)
T6346 = Transformer.from_crs(6346, 4326, always_xy=True)


def tile_lnglat(x, y, z=Z):
    n = 2 ** z
    lng = x / n * 360 - 180
    lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / n))))
    return lng, lat


def lidar_chm(fn):
    with laspy.open(fn) as f:
        h = f.header
        x0, y0 = math.floor(h.mins[0]), math.floor(h.mins[1])
        nx, ny = int(math.ceil(h.maxs[0])) - x0 + 1, int(math.ceil(h.maxs[1])) - y0 + 1
        gs = np.zeros((ny, nx)); gn = np.zeros((ny, nx)); surf = np.full((ny, nx), -np.inf)
        for p in f.chunk_iterator(3_000_000):
            ix = (np.asarray(p.x) - x0).astype(int); iy = (np.asarray(p.y) - y0).astype(int)
            z = np.asarray(p.z); c = np.asarray(p.classification)
            g = c == 2
            np.add.at(gs, (iy[g], ix[g]), z[g]); np.add.at(gn, (iy[g], ix[g]), 1)
            v = ~np.isin(c, [7, 18])
            np.maximum.at(surf, (iy[v], ix[v]), z[v])
    ground = np.where(gn > 0, gs / np.maximum(gn, 1), np.nan)
    idx = ndimage.distance_transform_edt(np.isnan(ground), return_distances=False, return_indices=True)
    ground = ndimage.uniform_filter(ground[tuple(idx)], 3)
    surf = np.where(np.isfinite(surf), surf, ground)
    chm = ndimage.median_filter(np.clip(surf - ground, 0, 80), 3)
    return chm, x0, y0


def flora_trees(data, bbox):
    """flora records inside bbox (EPSG:6346 x0, y0, x1, y1) -> arrays x, y, h, cr"""
    vdirs = sorted(glob.glob(os.path.join(data, "tiles", "v*", "flora", str(Z))))
    root = vdirs[-1]
    lng0, lat0 = T6346.transform(bbox[0], bbox[1])
    lng1, lat1 = T6346.transform(bbox[2], bbox[3])
    n = 2 ** Z
    tx0 = int((lng0 + 180) / 360 * n); tx1 = int((lng1 + 180) / 360 * n)
    ty = lambda lat: int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)
    out = []
    for X in range(tx0, tx1 + 1):
        for Y in range(ty(lat1), ty(lat0) + 1):
            fn = os.path.join(root, str(X), f"{Y}.bin")
            if not os.path.exists(fn):
                continue
            b = open(fn, "rb").read()
            a = np.frombuffer(b, dtype=np.dtype([("x", "<u2"), ("y", "<u2"), ("g", "<i2"), ("h4", "u1"), ("cr", "u1"),
                                                 ("sp", "u1"), ("fl", "u1"), ("prop", "<u2")]))
            fx = X + a["x"] / 65536.0; fy = Y + a["y"] / 65536.0
            lng = fx / n * 360 - 180
            lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * fy / n))))
            x, y = T4326.transform(lng, lat)
            out.append(np.stack([x, y, a["h4"] / 4.0, a["cr"] / 10.0, a["sp"], a["fl"]], 1))
    t = np.concatenate(out) if out else np.zeros((0, 6))
    m = (t[:, 0] >= bbox[0]) & (t[:, 0] < bbox[2]) & (t[:, 1] >= bbox[1]) & (t[:, 1] < bbox[3])
    return t[m]


def client(t):
    """forest.js treeHeight + addFillers on [x, y, h, cr, sp, fl] rows (fillers approximated per lidar tile)"""
    h = np.where(t[:, 2] <= 24, t[:, 2], 24 + (t[:, 2] - 24) * 0.5)
    t = t.copy(); t[:, 2] = h
    ok = (t[:, 5].astype(int) & (1 | 2 | 4)) == 0
    idx = np.flatnonzero(ok)
    from scipy.spatial import cKDTree
    kd = cKDTree(t[idx, :2])
    d, nb = kd.query(t[idx, :2], k=2)
    near = np.full(len(t), -1)
    good = (d[:, 1] < 22) & (d[:, 1] > 2)
    near[idx[good]] = idx[nb[good, 1]]
    add = []
    for i in idx[good]:
        j = near[i]
        if near[j] == i and j < i:
            continue
        add.append((i, j))
    f = []
    for k, (i, j) in enumerate(add):
        u = ((k * 2654435761) % 1000) / 1000
        f.append([(t[i, 0] + t[j, 0]) / 2, (t[i, 1] + t[j, 1]) / 2, (t[i, 2] + t[j, 2]) / 2 * (0.88 + 0.1 * u),
                  min(t[i, 3], t[j, 3]) * 0.8, t[i, 4], 128])
    return np.concatenate([t, np.array(f).reshape(-1, 6)]) if f else t


def main():
    use_client = "--client" in sys.argv
    if use_client:
        sys.argv.remove("--client")
    data, out = sys.argv[1], sys.argv[2]
    report = {"tiles": {}}
    allc = []
    for fn in sys.argv[3:]:
        chm, x0, y0 = lidar_chm(fn)
        ny, nx = chm.shape
        C = 30
        cy, cx = ny // C, nx // C
        chm = chm[:cy * C, :cx * C]
        blk = chm.reshape(cy, C, cx, C).transpose(0, 2, 1, 3).reshape(cy, cx, C * C)
        cover = (blk >= 2).mean(2)
        top = np.percentile(blk, 95, axis=2)
        sm = ndimage.gaussian_filter(chm, 1.0)
        peaks = (sm == ndimage.maximum_filter(sm, 5)) & (sm >= 10)
        pk = peaks.reshape(cy, C, cx, C).transpose(0, 2, 1, 3).reshape(cy, cx, C * C)
        tops_n = pk.sum(2)
        pkh = [[] for _ in range(cy * cx)]
        iy, ix = np.nonzero(peaks)
        for a, b in zip(iy, ix):
            pkh[(a // C) * cx + b // C].append(float(sm[a, b]))
        trees = flora_trees(data, (x0, y0, x0 + cx * C, y0 + cy * C))
        if use_client:
            trees = client(trees)
        # sim crown-disc cover on the 1 m grid
        disc = np.zeros((cy * C, cx * C), bool)
        for x, y, h, cr, sp, fl in trees:
            r = int(math.ceil(cr)); px, py = int(x - x0), int(y - y0)
            ya, yb, xa, xb = max(0, py - r), min(cy * C, py + r + 1), max(0, px - r), min(cx * C, px + r + 1)
            if ya >= yb or xa >= xb:
                continue
            gy, gx = np.mgrid[ya:yb, xa:xb]
            disc[ya:yb, xa:xb] |= (gx - px) ** 2 + (gy - py) ** 2 <= cr * cr
        dcover = disc.reshape(cy, C, cx, C).transpose(0, 2, 1, 3).reshape(cy, cx, C * C).mean(2)
        ci = ((trees[:, 1] - y0) // C).astype(int) * cx + ((trees[:, 0] - x0) // C).astype(int)
        cells = []
        for k in range(cy * cx):
            r, c = divmod(k, cx)
            th = trees[ci == k, 2]
            cells.append({"lidar_cover": float(cover[r, c]), "lidar_top": float(top[r, c]), "lidar_tops": int(tops_n[r, c]),
                          "lidar_top_med": float(np.median(pkh[k])) if pkh[k] else None,
                          "sim_n": int(len(th)), "sim_h_med": float(np.median(th)) if len(th) else None,
                          "sim_h_max": float(th.max()) if len(th) else None, "sim_disc_cover": float(dcover[r, c])})
        allc += cells
        report["tiles"][os.path.basename(fn)] = summarize(cells, trees)
        print(os.path.basename(fn), json.dumps(report["tiles"][os.path.basename(fn)]))
    report["all"] = summarize(allc, None)
    print("all", json.dumps(report["all"]))
    json.dump(report, open(out, "w"), indent=1)


def summarize(cells, trees):
    def med(v):
        v = [x for x in v if x is not None]
        return round(float(np.median(v)), 2) if v else None
    ha = 900 / 1e4
    out = {}
    for name, sel in (("forest", [c for c in cells if c["lidar_cover"] >= 0.6]), ("all", cells)):
        out[name] = {
            "cells": len(sel),
            "lidar_cover_med": med([c["lidar_cover"] for c in sel]),
            "lidar_top_p95_med_m": med([c["lidar_top"] for c in sel]),
            "lidar_treetop_h_med_m": med([c["lidar_top_med"] for c in sel]),
            "lidar_treetops_per_ha": med([c["lidar_tops"] / ha for c in sel]),
            "sim_trees_per_ha": med([c["sim_n"] / ha for c in sel]),
            "sim_h_med_m": med([c["sim_h_med"] for c in sel]),
            "sim_h_max_med_m": med([c["sim_h_max"] for c in sel]),
            "sim_disc_cover_med": med([c["sim_disc_cover"] for c in sel]),
        }
    if trees is not None and len(trees):
        out["sim_trees"] = int(len(trees))
        out["sim_h_all_med_m"] = round(float(np.median(trees[:, 2])), 2)
        out["sim_cr_all_med_m"] = round(float(np.median(trees[:, 3])), 2)
    return out


if __name__ == "__main__":
    main()
