"""Clear the runway approach surfaces in an existing flora tile dir (FRR runway 10/28), or count what penetrates them.

    .venv/bin/python build/approach_clear.py <tiles>/<version>/flora [--count] [--json out.json]

Rule (build/aeroway_clear.py, "approach surfaces"): a tree whose top stands above the AC 150/5300-13B Table 3-2
Surface 2 approach surface (20:1 from the threshold, 250 -> 700 ft wide, 5,000 ft long) or its 7:1 feathered edge is
topped just under it when that keeps >= 60 % and >= 6 m of the tree, else removed. Trees below the surface are
untouched. build/trees.py applies the same function per tile, on the same quantised records, so running this on a
tile set built before the rule gives the same bytes as a fresh trees.py build.

Only tiles under a surface are read; only tiles that change are rewritten, through os.replace, so a hardlinked copy
of another version's tiles (cp -al) never writes into the original files. --count writes nothing: it reports, per
runway end, the trees above the plain trapezoid (no feather), above the feathered ceiling, and the worst penetration.
"""
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C  # noqa: E402
import aeroway_clear as AC  # noqa: E402

Z = 15
FILL_R = 22.0                                   # web/js/trees/forest.js FILL_R
NO_FILL = 1 | 2 | 4                             # planted, near a home, OSM-mapped: no fillers (forest.js addFillers)


def tree_height(h):
    """web/js/trees/forest.js treeHeight: drawn height from the record height."""
    return np.where(h <= 24, h, 24 + (h - 24) * 0.5)


def fillers(xs, ys, rec):
    """Upper bound of the client's gap fillers for one tile: midpoint of each tree and its nearest neighbour within
    FILL_R (> 2 m), ground the pair's mean, height the pair's mean drawn height x 0.98 (the client's 0.88-0.98)."""
    ok = (rec["fl"] & NO_FILL) == 0
    idx = np.flatnonzero(ok)
    if len(idx) < 2:
        return (np.zeros(0),) * 4
    from scipy.spatial import cKDTree
    P = np.c_[np.asarray(xs)[idx], np.asarray(ys)[idx]]
    d, j = cKDTree(P).query(P, k=min(8, len(idx)), distance_upper_bound=FILL_R)
    nb = np.full(len(idx), -1)
    for r in range(len(idx)):
        for dd, jj in zip(d[r], j[r]):
            if np.isfinite(dd) and dd > 2.0:
                nb[r] = jj
                break
    pairs = {tuple(sorted((a, b))) for a, b in enumerate(nb) if b >= 0}
    if not pairs:
        return (np.zeros(0),) * 4
    a = np.array([p[0] for p in pairs])
    b = np.array([p[1] for p in pairs])
    g = rec["g"][idx] / 10.0
    h = tree_height(rec["h4"][idx] / 4.0)
    return ((P[a, 0] + P[b, 0]) / 2, (P[a, 1] + P[b, 1]) / 2, (g[a] + g[b]) / 2, (h[a] + h[b]) / 2 * 0.98)


def main():
    args = sys.argv[1:]
    if not args:
        sys.exit(__doc__)
    root = args[0]
    count_only = "--count" in args
    out_json = args[args.index("--json") + 1] if "--json" in args else None
    from pyproj import Transformer
    inv = Transformer.from_crs("EPSG:4326", "EPSG:5070", always_xy=True)
    fwd = Transformer.from_crs("EPSG:5070", "EPSG:4326", always_xy=True)
    surfs = AC.approach_surfaces(inv.transform)
    REC = AC.flora_dtype()
    ends = [s["runway"] for s in surfs]
    rep = {"flora_dir": root, "surface": AC.APPROACH_SURFACE, "feather_m": AC.FEATHER_M,
           "transition_slope": AC.TRANSITION_SLOPE,
           "thresholds": {s["runway"]: {"elev_m": round(s["elev_m"], 2)} for s in surfs},
           "tiles_checked": 0, "tiles_changed": [], "bytes_before": 0, "bytes_after": 0,
           "trees_under_surfaces": {e: 0 for e in ends},
           "penetrating_core": {e: 0 for e in ends}, "penetrating_feathered": {e: 0 for e in ends},
           "worst_penetration_m": {e: 0.0 for e in ends},
           "fillers_penetrating_core": {e: 0 for e in ends},
           "removed": {e: 0 for e in ends}, "capped": {e: 0 for e in ends}}
    for X, Y in AC.approach_tiles(surfs, fwd.transform, Z):
        p = os.path.join(root, str(Z), str(X), f"{Y}.bin")
        if not os.path.exists(p):
            continue
        rep["tiles_checked"] += 1
        raw = open(p, "rb").read()
        rec = np.frombuffer(raw, REC)
        lng, lat = AC.record_lnglat(rec, X, Y, Z)
        xs, ys = inv.transform(lng, lat)
        top = rec["g"] / 10.0 + rec["h4"] / 4.0
        for feather, key in ((False, "penetrating_core"), (True, "penetrating_feathered")):
            ceil, which, core = AC.approach_ceiling(surfs, xs, ys, feather=feather)
            pen = top > ceil
            for i, e in enumerate(ends):
                rep[key][e] += int((pen & (which == i)).sum())
                if not feather:
                    rep["trees_under_surfaces"][e] += int((core & (which == i)).sum())
                    sel = pen & (which == i)
                    if sel.any():
                        rep["worst_penetration_m"][e] = round(max(rep["worst_penetration_m"][e],
                                                                  float((top - ceil)[sel].max())), 2)
        # client gap fillers (web/js/trees/forest.js addFillers) are drawn between neighbouring tile trees: check them too
        fx, fy, fg, fh = fillers(xs, ys, rec)
        if len(fx):
            ceil, which, _ = AC.approach_ceiling(surfs, fx, fy, feather=False)
            pen = fg + fh > ceil
            for i, e in enumerate(ends):
                rep["fillers_penetrating_core"][e] += int((pen & (which == i)).sum())
        if count_only:
            continue
        new, st = AC.approach_filter(rec, X, Y, surfs, inv.transform, Z)
        for e in ends:
            rep["removed"][e] += st["removed"].get(e, 0)
            rep["capped"][e] += st["capped"].get(e, 0)
        b = new.tobytes()
        if b != raw:
            C.write_bytes(p, b)
            rep["tiles_changed"].append(f"{Z}/{X}/{Y}")
            rep["bytes_before"] += len(raw)
            rep["bytes_after"] += len(b)
    s = json.dumps(rep, indent=1)
    print(s)
    if out_json:
        open(out_json, "w").write(s + "\n")


if __name__ == "__main__":
    main()
