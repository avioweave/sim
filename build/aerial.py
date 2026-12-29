"""Plan (estimate) and prefetch VBMP aerial tiles for the county, under a hard disk cap.

  python3 build/aerial.py plan            # count tiles per zoom over the coverage, sample sizes, print MB estimate
  python3 build/aerial.py fetch [--max-gb 8] [--zooms 9-17] [--corridors]

Coverage (PTile keys):
  z9-z12  wide box (horizon terrain, textures for terrain z8-z11)
  z13-z17 county polygon + 2 km
  z18     corridors only: vehicle routes (rail, rivers, tour paths) + 150 m, downtown Front Royal, the airport
The server fills any other tile on demand through the same capped LRU cache.
"""
import argparse
import json
import os
import random
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server"))
import common as C  # noqa: E402
from aerial_cache import AerialCache  # noqa: E402

WIDE = (-78.7447, 38.487, -77.7043, 39.2866)
DOWNTOWN = (-78.2060, 38.9080, -78.1770, 38.9300)
AIRPORT = (-78.2660, 38.9135, -78.2440, 38.9215)


def coverage():
    from shapely.geometry import box
    from shapely.ops import transform
    poly = C.county_polygon()
    # buffer ~2 km in degrees (lat/lng scaled)
    poly_m = transform(lambda x, y: C.enu(y, x), poly)
    buf_m = poly_m.buffer(2000)
    buf = transform(lambda e, n: tuple(reversed(C.from_enu(e, n))), buf_m)
    sets = {}
    for z in range(9, 13):
        sets[z] = set(C.tiles_in_bbox(z, *WIDE))
    minx, miny, maxx, maxy = buf.bounds
    from shapely.prepared import prep
    pb = prep(buf)
    for z in range(13, 18):
        s = set()
        for x, y in C.tiles_in_bbox(z, minx, miny, maxx, maxy):
            so, we, no, ea = C.bounds(z, x, y)
            if pb.intersects(box(we, so, ea, no)):
                s.add((x, y))
        sets[z] = s
    sets[18] = corridor_tiles(18)
    return sets


def corridor_tiles(z, buf_m=150):
    from shapely.geometry import LineString, box
    from shapely.ops import unary_union
    from shapely.prepared import prep
    geoms = []
    rdir = os.path.join(C.DATA, "routes")
    if os.path.isdir(rdir):
        for f in os.listdir(rdir):
            if f.endswith(".json") and f != "index.json":
                d = json.load(open(os.path.join(rdir, f)))
                pts = [(p[0], p[1]) for p in d.get("points", [])]
                if len(pts) > 1:
                    geoms.append(LineString(pts).buffer(buf_m))
    for b in (DOWNTOWN, AIRPORT):
        e0, n0 = C.enu(b[1], b[0])
        e1, n1 = C.enu(b[3], b[2])
        geoms.append(box(e0, n0, e1, n1))
    u = prep(unary_union(geoms))
    full = unary_union(geoms)
    minx, miny, maxx, maxy = full.bounds
    la0, lo0 = C.from_enu(minx, miny)
    la1, lo1 = C.from_enu(maxx, maxy)
    out = set()
    for x, y in C.tiles_in_bbox(z, lo0, la0, lo1, la1):
        e0, n0, e1, n1 = C.local_box(z, x, y)
        if u.intersects(box(e0, n0, e1, n1)):
            out.add((x, y))
    return out


def sample_sizes(cache, sets, per_zoom=10, seed=7):
    rnd = random.Random(seed)
    avg = {}
    for z, s in sorted(sets.items()):
        keys = sorted(s)
        pick = rnd.sample(keys, min(per_zoom, len(keys))) if keys else []
        sizes = []
        for x, y in pick:
            b = cache.get(z, x, y)
            if b:
                sizes.append(len(b))
        avg[z] = (sum(sizes) / len(sizes)) if sizes else 20000.0
    return avg


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["plan", "fetch"])
    ap.add_argument("--max-gb", type=float, default=8.0)
    ap.add_argument("--zooms", default="9-18")
    ap.add_argument("--rate", type=float, default=3.0)
    a = ap.parse_args()
    lo, hi = (int(v) for v in a.zooms.split("-"))
    cap = int(a.max_gb * 1024 ** 3)
    cache = AerialCache(os.path.join(C.DATA, "aerial-cache"), cap_bytes=cap, rate=a.rate)
    sets = {z: s for z, s in coverage().items() if lo <= z <= hi}
    avg = sample_sizes(cache, sets)
    est_total = 0
    rows = []
    for z in sorted(sets):
        mb = len(sets[z]) * avg[z] / 1e6
        est_total += mb
        rows.append({"z": z, "tiles": len(sets[z]), "avg_kb": round(avg[z] / 1e3, 1), "est_mb": round(mb, 1)})
    plan = {"rows": rows, "est_total_mb": round(est_total, 1), "cap_mb": round(cap / 1e6), "cache_mb_now": round(cache.total / 1e6, 1),
            "tiles": sum(len(s) for s in sets.values()), "minutes_at_rate": round(sum(len(s) for s in sets.values()) / a.rate / 60, 1)}
    print(json.dumps(plan, indent=1))
    C.write_json(os.path.join(C.DATA, "aerial-plan.json"), plan)
    if a.cmd == "plan":
        return
    if est_total * 1e6 > cap * 0.9:
        print("estimate exceeds 90% of the cap; refusing", file=sys.stderr)
        sys.exit(2)
    todo = [(z, x, y) for z in sorted(sets) for (x, y) in sorted(sets[z])
            if not os.path.exists(cache.path("raw", z, x, y, "img")) and not os.path.exists(cache.path("raw", z, x, y, "img") + ".none")]
    t0 = time.time()
    log = open(os.path.join(C.DATA, "aerial-fetch.log"), "w")   # truncated each run (bounded)
    print(f"to fetch: {len(todo)}", file=log, flush=True)
    from concurrent.futures import ThreadPoolExecutor
    stop = {"flag": False}

    def one(item):
        if stop["flag"]:
            return
        z, x, y = item
        b = cache.get(z, x, y)
        if b is None and time.time() < cache.blocked_until:
            stop["flag"] = True
        if cache.total > cap * 0.98:
            stop["flag"] = True

    with ThreadPoolExecutor(max_workers=3) as ex:   # the shared limiter still caps the request rate
        for i, _ in enumerate(ex.map(one, todo)):
            if i % 250 == 0:
                print(f"{i}/{len(todo)} cache {cache.total / 1e6:.0f} MB stats {cache.stats} {time.time() - t0:.0f}s",
                      file=log, flush=True)
    if stop["flag"]:
        print("stopped early (upstream refused or cap reached)", file=log, flush=True)
    print(f"done {cache.stats} cache {cache.total / 1e6:.0f} MB in {time.time() - t0:.0f}s", file=log, flush=True)
    log.close()


if __name__ == "__main__":
    main()
