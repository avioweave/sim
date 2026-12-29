"""Aviation markers on transmission spans (FAA AC 70/7460-1M, chapters 3 and 11), added to tall span records.

Order of evidence:
1. Real FAA Digital Obstacle File (DOF, public domain) CATENARY entries (here 200-307 ft AGL, i.e. high wires over
   valleys, not the ~40-58 m towers): the transmission span passing within 150 m of the entry is marked as the DOF says:
   marking S = spherical markers; N / U (none / unknown) = no markers. Lighting codes are used as given (all entries
   here are N or U, so no catenary lights).
2. Only where no DOF entry covers a span, markers are inferred where the AC says they are expected:
   - spans crossing the Shenandoah forks (NHD flowlines named "... Shenandoah River"),
   - spans within 1,500 ft (457 m) of the Front Royal-Warren County Airport (FRR) runway,
   - spans whose wire is more than 200 ft (61 m) above the ground somewhere along it (valley crossings).
   Inferred spans on transmission lines (all 'tall' spans are >= 69 kV) also get lighted (steady red) markers at
   night. They are labelled "markers (inferred from FAA guidance)".
Marker size and spacing used here (AC: 36 in on extensive spans, 20 in or 12 in on short ones; equal spacing; colors
aviation orange, white, yellow alternating with orange at both ends; all orange when fewer than 4):
   span >= 300 m: 36 in, <= 61 m apart;  100-300 m: 20 in, <= 45 m;  < 100 m: 12 in, <= 30 m.
The span record gets a 15th field: {"src": "faa-dof"|"inferred", "why", "in", "n", "lit", "oas"}.
"""
import gzip
import json
import math
import os

import common as C

DOF_R = 150.0
FRR_M = 457.0
VALLEY_M = 61.0


def plan(L):
    """(diameter in inches, marker count) for a span of L metres."""
    if L >= 300:
        d, gap = 36, 61.0
    elif L >= 100:
        d, gap = 20, 45.0
    else:
        d, gap = 12, 30.0
    return d, max(1, int(math.ceil(L / gap)) - 1)


def seg_dist(p, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    L2 = dx * dx + dy * dy or 1.0
    t = max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2))
    return math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t)


def seg_seg_dist(a, b, c, d):
    def ccw(p, q, r):
        return (r[1] - p[1]) * (q[0] - p[0]) > (q[1] - p[1]) * (r[0] - p[0])
    if ccw(a, c, d) != ccw(b, c, d) and ccw(a, b, c) != ccw(a, b, d):
        return 0.0
    return min(seg_dist(a, c, d), seg_dist(b, c, d), seg_dist(c, a, b), seg_dist(d, a, b))


def mark_spans(out, sources, tall_z, surface=None):
    from shapely.geometry import LineString
    spans = [s for z, s in out.spans if z == tall_z and s[8] == "t"]
    stats = {"transmission_spans": len(spans), "dof_catenary_entries": 0, "dof_matched": 0, "dof_marked_spans": 0,
             "dof_unmarked_codes": 0, "inferred_river": 0, "inferred_frr": 0, "inferred_valley": 0, "lit": 0}
    # 1. DOF catenary entries
    p = os.path.join(sources, "faa-obstacles", "norm.geojson.gz")
    dof = []
    if os.path.exists(p):
        with gzip.open(p, "rt") as fh:
            for f in json.load(fh)["features"]:
                pr = f["properties"]
                if pr.get("type") == "CATENARY":
                    lng, lat = f["geometry"]["coordinates"][:2]
                    dof.append((C.enu(lat, lng), pr))
    stats["dof_catenary_entries"] = len(dof)
    done = set()
    for (e, n), pr in dof:
        best = None
        for i, s in enumerate(spans):
            d = seg_dist((e, n), (s[0], s[1]), (s[3], s[4]))
            if d < DOF_R and (best is None or d < best[1]):
                best = (i, d)
        if best is None:
            continue
        stats["dof_matched"] += 1
        i = best[0]
        L = math.hypot(spans[i][3] - spans[i][0], spans[i][4] - spans[i][1])
        if pr.get("marking") != "S":
            stats["dof_unmarked_codes"] += 1
            done.add(i)          # the real entry says no / unknown markers: leave it as is, do not infer
            continue
        d, k = plan(L)
        lit = 0 if pr.get("lighting") in ("N", "U", None) else 1
        if i in done and len(spans[i]) > 14:
            spans[i][14]["oas"] += "," + pr["oas"]
            continue
        spans[i].append({"src": "faa-dof", "why": f"FAA DOF catenary {pr['oas']} (marking S, lighting {pr.get('lighting')})",
                         "in": d, "n": k, "lit": lit, "oas": pr["oas"]})
        done.add(i)
        stats["dof_marked_spans"] += 1
    # 2. inferred where the AC expects markers
    rivers = []
    for f in C.load_geojson("nhd-flowlines")["features"]:
        nm = f["properties"].get("gnis_name") or ""
        if "Shenandoah" in nm:
            g = f["geometry"]
            for line in ([g["coordinates"]] if g["type"] == "LineString" else g["coordinates"]):
                m = [C.enu(c[1], c[0]) for c in line]
                if len(m) >= 2:
                    rivers.append(LineString(m))
    from shapely.strtree import STRtree
    rt = STRtree(rivers) if rivers else None
    rw = None
    ap = os.path.join(C.DATA, "routes", "airport.json")
    if os.path.exists(ap):
        a = json.load(open(ap))
        rw = (tuple(a["west_end"]), tuple(a["east_end"]))
    for i, s in enumerate(spans):
        if i in done:
            continue
        A, B = (s[0], s[1]), (s[3], s[4])
        L = math.hypot(B[0] - A[0], B[1] - A[1])
        why = None
        ln = LineString([A, B])
        if rt is not None and any(ln.intersects(rivers[j]) for j in rt.query(ln)):
            why = "crosses the Shenandoah"
            stats["inferred_river"] += 1
        elif rw and seg_seg_dist(A, B, rw[0], rw[1]) < FRR_M:
            why = "within 1,500 ft of the FRR runway"
            stats["inferred_frr"] += 1
        elif surface is not None and L > 150:
            import numpy as np
            ts = np.linspace(0.1, 0.9, 9)
            pts = [(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t) for t in ts]
            ll = [C.from_enu(e, n) for e, n in pts]
            g = surface.sample(np.array([q[0] for q in ll]), np.array([q[1] for q in ll]))
            ga = surface.sample(np.array([C.from_enu(*A)[0]]), np.array([C.from_enu(*A)[1]]))[0]
            gb = surface.sample(np.array([C.from_enu(*B)[0]]), np.array([C.from_enu(*B)[1]]))[0]
            wa, wb = ga + s[2] / 0.78, gb + s[5] / 0.78          # shield wire at the tower peaks
            wire = wa + (wb - wa) * ts - 4 * s[7] * L * ts * (1 - ts)
            if float((wire - g).max()) > VALLEY_M:
                why = "more than 200 ft above a valley"
                stats["inferred_valley"] += 1
        if why:
            d, k = plan(L)
            s.append({"src": "inferred", "why": why, "in": d, "n": k, "lit": 1, "oas": ""})
            stats["lit"] += 1
    stats["marked_spans"] = sum(1 for s in spans if len(s) > 14)
    stats["markers"] = sum(s[14]["n"] for s in spans if len(s) > 14)
    return stats
