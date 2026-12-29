"""Rail network for the train: the avioweave-terrain track graph (every mapped track, tracks the imagery confirmed,
newly detected tracks flagged for review, switches, bridges, level crossings) turned into the sim's local frame with
track heights, as routes/railnet.json.

  routes/railnet.json
    nodes     {id: [e, n, h]}                       graph nodes (string ids from the track graph): ends, switches, ...
    edges     [{id, a, b, pts: [[e, n, h]], len, service, usage, type, name, bridge, source, confidence, review,
                parallel_group, yard, track}]       resampled every 5 m; service = null on main / branch track
    switches  [{node, trunk, legs: [straight, diverging], side: 'L'|'R', tagged, placed_by, turnout, at, dir}]
    diamonds  [{node, pairs: [[e1, e2], [e3, e4]]}]
    bridges   [{way, edges, length, over, structure, guessed, spans, clear, at, inferred}]
    ends      [{node, edge, atA, at, type: 'border'|'stub', inset}]
    crossings [{e, n, kind, fra, node}]             level crossings (horn, gates) and grade separations
    yards     [{id, name, tracks, at}]

Input: the track graph JSON written by avioweave-terrain (`python -m avt.rail.run write`, file rail/graph.json; format
docs/FORMAT-rail.md there), from COUNTY_SIM_RAIL_GRAPH or <sources>/avioweave-rail/graph.json. Its mapped parts come
from OpenStreetMap (ODbL) and FRA NARN (public domain); detection used USDA NAIP (public domain). Heights: USGS 3DEP
DEM smoothed along the track (rail grades are gentle), bridges straight between their abutments, at least 6 m over
the river surface.

Run: COUNTY_SIM_DATA=<data> COUNTY_SIM_RAIL_GRAPH=<graph.json> .venv/bin/python build/railnet.py
"""
import json
import math
import os
import sys
from collections import Counter, defaultdict

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C  # noqa: E402

SOURCES = os.path.expanduser(os.environ.get("COUNTY_SIM_SOURCES", os.path.join(C.DATA, "sources")))
GRAPH = os.path.expanduser(os.environ.get("COUNTY_SIM_RAIL_GRAPH", os.path.join(SOURCES, "avioweave-rail", "graph.json")))
STEP = 5.0


def r1(v):
    return round(float(v), 1)


def resample_line(pts, step):
    out = [pts[0]]
    acc = 0.0
    for i in range(1, len(pts)):
        p0, p1 = pts[i - 1], pts[i]
        seg = math.dist(p0, p1)
        if seg <= 0:
            continue
        t = step - acc
        while t < seg - 1e-6:
            f = t / seg
            out.append((p0[0] + (p1[0] - p0[0]) * f, p0[1] + (p1[1] - p0[1]) * f))
            t += step
        acc = seg - (t - step)
    if math.dist(out[-1], pts[-1]) > 0.3:
        out.append(pts[-1])
    else:
        out[-1] = pts[-1]
    return out


def smooth(a, win):
    a = np.asarray(a, dtype="float64")
    if len(a) < 3 or win <= 1:
        return a
    win = min(win, len(a) | 1)
    pad = win // 2
    ap = np.concatenate([np.full(pad, a[0]), a, np.full(win - 1 - pad, a[-1])])
    return np.convolve(ap, np.ones(win) / win, mode="valid")


def unit(dx, dy):
    L = math.hypot(dx, dy) or 1.0
    return dx / L, dy / L


SERVICE = {"siding": "siding", "yard": "yard", "spur": "spur", "crossover": "crossover", "industry": "spur",
           "detected": "spur"}


def main():
    from shapely.geometry import LineString, Point
    from shapely.ops import transform
    g = json.load(open(GRAPH))
    county = transform(lambda x, y: C.enu(y, x), C.county_polygon())
    pos = {n["id"]: C.enu(n["lat"], n["lon"]) for n in g["nodes"]}
    kinds = {n["id"]: n for n in g["nodes"]}
    edges = []
    for e in g["edges"]:
        line = [C.enu(la, lo) for lo, la in e["pts"]]
        line[0], line[-1] = pos[e["a"]], pos[e["b"]]
        edges.append({"src": e, "line": line})
    surf = C.Surface(use_1m=True)
    # rivers (bridge decks at least 6 m above the water surface)
    rivers, rroutes = {}, {}
    for nm in ("river-south-fork", "river-north-fork"):
        p = os.path.join(C.DATA, "routes", nm + ".json")
        if os.path.exists(p):
            d = json.load(open(p))
            rivers[nm] = LineString([(q[0], q[1]) for q in d["points"]])
            rroutes[nm] = np.array([[q[0], q[1], q[2]] for q in d["points"]])
    bridge_edges = {eid for b in g["bridges"] for eid in b["edges"]}
    bridge_min = {}
    for x in edges:
        e = x["src"]
        if e["id"] not in bridge_edges:
            continue
        ln = LineString(x["line"])
        for nm, rl in rivers.items():
            if ln.intersects(rl):
                q = ln.intersection(rl)
                q = q if q.geom_type == "Point" else q.centroid
                R = rroutes[nm]
                i = int(np.hypot(R[:, 0] - q.x, R[:, 1] - q.y).argmin())
                w = float(R[i, 2]) + 0.35 + 6.0
                for nid in (e["a"], e["b"]):
                    bridge_min[nid] = max(bridge_min.get(nid, -1e9), w)
    bridge_end = {nid for x in edges if x["src"]["id"] in bridge_edges for nid in (x["src"]["a"], x["src"]["b"])}
    node_h = {}
    for nid, (e0, n0) in pos.items():
        pts = [(e0 + dx, n0 + dy) for dx in (-60, -30, 0, 30, 60) for dy in (-60, -30, 0, 30, 60)]
        ll = [C.from_enu(a, b) for a, b in pts]
        hs = surf.sample([a for a, _ in ll], [b for _, b in ll])
        node_h[nid] = max(float(np.median(hs)), float(hs[12]) - 0.25)
        if nid in bridge_end:
            node_h[nid] = max(node_h[nid], float(hs[12]), bridge_min.get(nid, -1e9))
    out_edges = []
    for x in edges:
        e = x["src"]
        pts = resample_line(x["line"], STEP)
        ll = [C.from_enu(a, b) for a, b in pts]
        gh = np.asarray(surf.sample([a for a, _ in ll], [b for _, b in ll]), dtype="float64")
        ha, hb = node_h[e["a"]], node_h[e["b"]]
        is_bridge = e["id"] in bridge_edges
        s = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(np.array(pts), axis=0).T))])
        f = s / (s[-1] or 1)
        if is_bridge:
            h = ha + (hb - ha) * f
        else:
            sm = smooth(gh, 41)
            corr = (ha - sm[0]) * (1 - f) + (hb - sm[-1]) * f
            h = sm + corr
            for _ in range(2):
                h = smooth(np.maximum(h, gh - 0.25), 7)
            h = np.maximum(h, gh - 0.25)
            h[0], h[-1] = ha, hb
        typ = e["type"]
        out_edges.append({"id": e["id"], "a": e["a"], "b": e["b"], "type": typ,
                          "service": SERVICE.get(typ), "usage": "branch" if typ == "branch" else ("main" if typ == "main" else None),
                          "name": e.get("name"), "bridge": bool(is_bridge), "source": e["source"], "confidence": e.get("confidence"),
                          "review": bool(e.get("review")), "parallel_group": e.get("parallel_group"), "yard": e.get("yard"),
                          "track": e.get("track"), "activity": e.get("usage"), "observed": bool(e.get("observed")),
                          "pts": [[r1(a), r1(b), round(float(z), 2)] for (a, b), z in zip(pts, h)], "len": r1(s[-1])})
    E = {e["id"]: e for e in out_edges}
    inc = defaultdict(list)
    for e in out_edges:
        inc[e["a"]].append((e["id"], 0))
        inc[e["b"]].append((e["id"], 1))

    def leave_dir(eid, end, reach=4):
        p = E[eid]["pts"]
        if end == 0:
            q = p[min(len(p) - 1, reach)]
            return unit(q[0] - p[0][0], q[1] - p[0][1])
        q = p[max(0, len(p) - 1 - reach)]
        return unit(q[0] - p[-1][0], q[1] - p[-1][1])
    gsw = {s["node"]: s for s in g["switches"]}
    switches, diamonds = [], []
    for nid, lst in inc.items():
        if len(lst) == 3:
            d = [leave_dir(*x) for x in lst]
            best = None
            for i in range(3):
                for j in range(i + 1, 3):
                    dot = d[i][0] * d[j][0] + d[i][1] * d[j][1]
                    if best is None or dot > best[0]:
                        best = (dot, i, j)
            _, i, j = best
            t = 3 - i - j
            tr = d[t]
            li, lj = (i, j) if (d[i][0] * tr[0] + d[i][1] * tr[1]) < (d[j][0] * tr[0] + d[j][1] * tr[1]) else (j, i)
            fwd = (-tr[0], -tr[1])
            dv = d[lj]
            cross = fwd[0] * dv[1] - fwd[1] * dv[0]
            src = gsw.get(nid, {})
            switches.append({"node": nid, "trunk": lst[t][0], "legs": [lst[li][0], lst[lj][0]], "side": "L" if cross > 0 else "R",
                             "tagged": bool(src.get("osm_tagged")), "placed_by": src.get("placed_by", "mapped"),
                             "turnout": src.get("turnout_number_est"), "at": [r1(pos[nid][0]), r1(pos[nid][1])],
                             "dir": [round(fwd[0], 3), round(fwd[1], 3)]})
        elif len(lst) == 4:
            d = [leave_dir(*x) for x in lst]
            used, pairs = set(), []
            for i in range(4):
                if i in used:
                    continue
                j = min((j for j in range(4) if j != i and j not in used), key=lambda j: d[i][0] * d[j][0] + d[i][1] * d[j][1])
                used |= {i, j}
                pairs.append([lst[i][0], lst[j][0]])
            diamonds.append({"node": nid, "pairs": pairs})
    # bridges from the graph; structure: recorded class, else a guess by length and what it crosses (labelled guessed)
    water_names = {"river-south-fork": "South Fork Shenandoah River", "river-north-fork": "North Fork Shenandoah River"}
    bridges = []
    for b in g["bridges"]:
        eids = [x for x in b["edges"] if x in E]
        if not eids:
            continue
        L = sum(E[i]["len"] for i in eids)
        pts = [p for i in eids for p in E[i]["pts"]]
        ln = LineString([(p[0], p[1]) for p in pts])
        hits = [water_names[nm] for nm, rl in rivers.items() if ln.intersects(rl)]
        over = hits[0] if len(hits) == 1 else ("Shenandoah River (below the forks)" if hits else None)
        if over is None and b["over_names"]:
            over = ", ".join(b["over_names"])
        if over is None:
            over = {"road": "a road", "river": "a river", "stream": "a stream"}.get((b["over"] or ["?"])[0], "a gap (guessed)")
        ll = [C.from_enu(p[0], p[1]) for p in pts]
        gh = np.asarray(surf.sample([a for a, _ in ll], [q for _, q in ll]))
        clear = float(max(p[2] for p in pts) - gh.min())
        cls = b["class"]
        guessed = cls == "bridge"
        if cls == "trestle":
            st = "trestle"
        elif cls == "truss":
            st = "through-truss"
        elif cls in ("girder", "viaduct"):
            st = "deck-girder"
        elif hits and L >= 90:
            st = "through-truss"
        elif L >= 12:
            st = "deck-girder"
        else:
            st = "concrete-box"
        nspan = max(1, round(L / (45 if st == "through-truss" else 6 if st == "trestle" else 25)))
        bridges.append({"way": b["id"], "edges": eids, "length": r1(L), "over": over, "over_kind": b["over"], "structure": st,
                        "guessed": guessed, "spans": nspan, "clear": r1(clear), "inferred": b["inferred"],
                        "at": [r1(pts[len(pts) // 2][0]), r1(pts[len(pts) // 2][1])]})
    ends = []
    for nid, lst in inc.items():
        if len(lst) != 1:
            continue
        eid, end = lst[0]
        border = bool(kinds[nid].get("border")) or nid.startswith("b") or county.buffer(800).exterior.distance(Point(pos[nid])) < 150
        ends.append({"node": nid, "edge": eid, "atA": end == 0, "at": [r1(pos[nid][0]), r1(pos[nid][1])],
                     "type": "border" if border else "stub", "inset": 15.0 if border else 5.0,
                     "bumper": bool(kinds[nid].get("bumper"))})
    crossings = []
    for x in g["crossings"]:
        e, n = C.enu(x["lat"], x["lon"])
        crossings.append({"e": r1(e), "n": r1(n), "kind": x["kind"], "fra": x.get("fra"), "node": x.get("node")})
    yards = []
    for y in g["yards"]:
        o = [C.enu(la, lo) for lo, la in y["outline"]]
        yards.append({"id": y["id"], "name": y["name"], "tracks": y["max_tracks_side_by_side"],
                      "at": [r1(sum(p[0] for p in o) / len(o)), r1(sum(p[1] for p in o) / len(o))]})
    nodes = {nid: [r1(p[0]), r1(p[1]), round(node_h[nid], 2)] for nid, p in pos.items() if nid in inc}
    in_county = county.buffer(0)
    stats = {"edges": len(out_edges), "km": round(sum(e["len"] for e in out_edges) / 1000, 1),
             "km_in_county": round(sum(e["len"] for e in out_edges if in_county.contains(Point(e["pts"][len(e["pts"]) // 2][:2]))) / 1000, 1),
             "by_type": dict(Counter(e["type"] for e in out_edges)),
             "by_source": {k: round(sum(e["len"] for e in out_edges if e["source"] == k) / 1000, 2) for k in set(e["source"] for e in out_edges)},
             "review": sum(1 for e in out_edges if e["review"]),
             "by_activity": dict(Counter(e["activity"] for e in out_edges if e.get("activity"))),
             "observed": sum(1 for e in out_edges if e["observed"]), "corrections": len((g.get("corrections") or {}).get("applied", [])),
             "switches": len(switches), "switches_detected": sum(1 for s in switches if s["placed_by"] == "detected"),
             "switches_osm_tagged": sum(1 for s in switches if s["tagged"]), "diamonds": len(diamonds),
             "bridges": len(bridges), "yards": len(yards), "ends_border": sum(1 for x in ends if x["type"] == "border"),
             "ends_stub": sum(1 for x in ends if x["type"] == "stub"),
             "river_bridges": [(b["over"], b["length"], b["structure"]) for b in bridges if "River" in b["over"]]}
    doc = {"source": "avioweave-terrain track graph: OpenStreetMap contributors (ODbL) and FRA North American Rail Network "
                     "(public domain) tracks, checked against USDA NAIP imagery, plus manual corrections measured on NAIP; newly detected tracks are flagged review",
           "graph": {"generator": g.get("generator"), "built_utc": g.get("built_utc"), "naip_year": g.get("imagery", {}).get("naip_year")},
           "stats": stats, "nodes": nodes, "edges": out_edges, "switches": switches, "diamonds": diamonds, "bridges": bridges,
           "ends": ends, "crossings": crossings, "yards": yards}
    C.write_json(os.path.join(C.DATA, "routes", "railnet.json"), doc)
    print(json.dumps(stats, indent=1))


if __name__ == "__main__":
    main()
