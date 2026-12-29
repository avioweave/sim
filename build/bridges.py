"""Bridge decks for roads and rail where they cross water (and OSM-tagged road bridges), tile layer `brg` (z14).

    COUNTY_SIM_DATA=<data> COUNTY_SIM_SOURCES=<data>/sources .venv/bin/python build/bridges.py

The DEM is bare earth (bridges removed), so a road or rail line draped on it dips into every river. For each county
road centreline and rail line:
- over-water pieces: intersection with NHD area / waterbody polygons (rivers, ponds), at least MIN_SPAN m long and
  really crossing (the middle of the piece lies inside the water, not along its edge);
- small streams (NHD flowlines without a polygon): culverts, ignored unless the road dips into the stream channel
  in the DEM (a notch more than NOTCH_M deeper than the road on both sides within 25 m);
- OSM-tagged road bridges (highway + bridge=*) matched to the county centreline even where no water is mapped
  (overpasses whose deck the bare-earth DEM removed).
Each span gets a source: `osm` (an OSM bridge way along it), `nbi` (an FHWA National Bridge Inventory point within
40 m) or `inferred` (neither; shown as "bridge (inferred)"). The deck spans bank to bank at the higher bank height
(at least 2 m over the water), with gentle approach ramps (5 %, 10-60 m) and piers every <= 30 m on spans over 30 m.
Records (heights in metres NAVD88 before exaggeration):
  {"k": "road"|"rail", "src": "osm"|"nbi"|"inferred", "name", "w": deck width m,
   "c": [e, n, ...] deck centreline incl. ramps (every ~4 m), "h": [height per point], "d": [1 on the deck proper,
   0 on ramps], "piers": [[e, n], ...], "span": metres over water / under the deck}
"""
import json
import math
import os
import sys
import time
from collections import Counter, defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C  # noqa: E402

Z = 14
MIN_SPAN = 6.0          # culverts under 6 m are ignored (unless the road dips into the channel)
NOTCH_M = 2.0
STEP = 4.0
RAMP_GRADE = 0.05
PIER_MAX = 30.0
SOURCES = C.env_path("COUNTY_SIM_SOURCES", os.path.join(C.DATA, "sources"))


def to_m(coords):
    return [C.enu(lat, lng) for lng, lat in ((c[0], c[1]) for c in coords)]


def lines_of(geom):
    t = geom["type"]
    if t == "LineString":
        return [geom["coordinates"]]
    if t == "MultiLineString":
        return geom["coordinates"]
    return []


def polys_of(geom):
    t = geom["type"]
    if t == "Polygon":
        return [geom["coordinates"]]
    if t == "MultiPolygon":
        return geom["coordinates"]
    return []


def road_width(speed):
    if speed and speed >= 55:
        return 11.0
    if speed and speed >= 45:
        return 9.0
    if speed and speed >= 35:
        return 8.0
    return 6.0


class Bridges:
    def __init__(self):
        from shapely.geometry import Polygon, LineString
        from shapely.strtree import STRtree
        self.S = C.Surface()
        polys = []
        for name in ("nhd-areas", "nhd-waterbodies"):
            for f in C.load_geojson(name)["features"]:
                for poly in polys_of(f["geometry"]):
                    try:
                        pg = Polygon(to_m(poly[0]), [to_m(r) for r in poly[1:]]).buffer(0)
                    except Exception:
                        continue
                    if not pg.is_empty and pg.area > 30:
                        polys.append(pg)
        self.water = polys
        self.wtree = STRtree(polys)
        flows = []
        for f in C.load_geojson("nhd-flowlines")["features"]:
            for line in lines_of(f["geometry"]):
                m = to_m(line)
                if len(m) >= 2:
                    flows.append(LineString(m))
        self.flows = flows
        self.ftree = STRtree(flows)
        self.nbi = []
        for f in C.load_geojson("nbi-bridges")["features"]:
            p = f["properties"]
            lng, lat = f["geometry"]["coordinates"][:2]
            e, n = C.enu(lat, lng)
            self.nbi.append((e, n, p))
        self.osm = []
        p = os.path.join(SOURCES, "osm-3d", "overpass-3d.json.gz")
        if os.path.exists(p):
            import gzip
            with gzip.open(p, "rt") as fh:
                d = json.load(fh)
            for el in d["elements"]:
                t = el.get("tags", {})
                if el["type"] == "way" and t.get("bridge") not in (None, "no") and "geometry" in el and (t.get("highway") or t.get("railway")):
                    m = [C.enu(g["lat"], g["lon"]) for g in el["geometry"] if g]
                    if len(m) >= 2:
                        self.osm.append((LineString(m), t, el["id"]))
        self.otree = STRtree([o[0] for o in self.osm]) if self.osm else None
        self.stats = Counter()

    def dem(self, pts):
        import numpy as np
        lat, lng = zip(*[C.from_enu(e, n) for e, n in pts])
        return np.asarray(self.S.sample(np.array(lat), np.array(lng)), dtype=float)

    # ------------------------------------------------ spans along one line
    def spans(self, line, kind):
        """[(s0, s1, why, extra)] distances along the line that need a deck."""
        from shapely.geometry import Point
        out = []
        L = line.length
        for i in self.wtree.query(line):
            pg = self.water[i]
            inter = line.intersection(pg)
            for g in getattr(inter, "geoms", [inter]):
                if g.is_empty or g.geom_type != "LineString" or g.length < MIN_SPAN:
                    continue
                mid = g.interpolate(0.5, normalized=True)
                if pg.boundary.distance(mid) < 1.5:
                    continue       # runs along the shore, not across
                a, b = line.project(Point(g.coords[0])), line.project(Point(g.coords[-1]))
                a, b = min(a, b), max(a, b)
                if a < 0.5 and b > L - 0.5:
                    continue       # the whole clipped line is "in" water: digitizing artefact
                out.append((a, b, "water", None))
        # culverts: flowline crossings outside the polygons; only where the DEM shows the road dipping into the channel
        for i in self.ftree.query(line):
            x = line.intersection(self.flows[i])
            for g in getattr(x, "geoms", [x]):
                if g.is_empty or g.geom_type != "Point":
                    continue
                s = line.project(g)
                if any(a - 3 <= s <= b + 3 for a, b, _, _ in out):
                    continue
                self.stats[f"{kind}_stream_crossings"] += 1
                ss = [max(0, min(L, s + d)) for d in range(-25, 26, 2)]
                h = self.dem([line.interpolate(v).coords[0] for v in ss])
                mid = int(h[len(h) // 2 - 3:len(h) // 2 + 4].argmin()) + len(h) // 2 - 3
                left, right = h[:max(1, mid - 2)].max(), h[min(len(h) - 1, mid + 3):].max()
                if min(left, right) - h[mid] > NOTCH_M:
                    lvl = min(left, right) - 0.5
                    i0 = mid
                    while i0 > 0 and h[i0 - 1] < lvl:
                        i0 -= 1
                    i1 = mid
                    while i1 < len(h) - 1 and h[i1 + 1] < lvl:
                        i1 += 1
                    a, b = ss[i0], ss[i1]
                    if b - a >= 2:
                        out.append((a, b, "notch", None))
                        self.stats[f"{kind}_culvert_dips_bridged"] += 1
        # OSM bridge ways along this line (any bridge, water or not)
        if self.otree is not None:
            for i in self.otree.query(line.buffer(12)):
                ol, t, oid = self.osm[i]
                if kind == "road" and not t.get("highway") or kind == "rail" and not t.get("railway"):
                    continue
                if ol.length < 8:
                    continue
                pa, pb = Point(ol.coords[0]), Point(ol.coords[-1])
                if line.distance(pa) > 12 or line.distance(pb) > 12:
                    continue
                a, b = sorted((line.project(pa), line.project(pb)))
                if b - a < 0.6 * ol.length:
                    continue        # crosses rather than follows
                out.append((a, b, "osm", (oid, t)))
        # merge overlaps
        out.sort()
        merged = []
        for a, b, why, ex in out:
            if merged and a <= merged[-1][1] + 5:
                m = merged[-1]
                pri = {"osm": 0, "water": 1, "notch": 2}
                w2, e2 = (m[2], m[3]) if pri[m[2]] <= pri[why] else (why, ex)
                merged[-1] = (m[0], max(m[1], b), w2, e2)
            else:
                merged.append((a, b, why, ex))
        return merged

    def deck(self, line, a, b, why, ex, kind, name, width, min_deck=None, ramp_max=60.0):
        from shapely.geometry import Point
        L = line.length
        # bank heights: the highest ground within 8 m outside each end
        outA = [max(0.0, a - d) for d in (2, 4, 6, 8)]
        outB = [min(L, b + d) for d in (2, 4, 6, 8)]
        hA = float(self.dem([line.interpolate(v).coords[0] for v in outA]).max())
        hB = float(self.dem([line.interpolate(v).coords[0] for v in outB]).max())
        inside = [a + (b - a) * k / 8 for k in range(9)]
        hw = float(self.dem([line.interpolate(v).coords[0] for v in inside]).min())
        deck = max(hA, hB) + (0.3 if why == "osm" else 0.5)
        if why in ("water", "notch"):
            deck = max(deck, hw + 2.0)
        if min_deck is not None:
            deck = max(deck, min_deck)          # grade separation: clearance over the line underneath
        # approach ramps descend at RAMP_GRADE from the deck end until they meet the ground (not just the bank
        # height: a road that keeps falling away beyond the bank would otherwise be left with a step at the ramp end)
        def ramp_len(s_end, sgn):
            vs = [s_end + sgn * d for d in range(2, int(ramp_max) + 1, 2)]
            vs = [v for v in vs if 0.0 <= v <= L]
            if not vs:
                return 10.0
            gv = self.dem([line.interpolate(v).coords[0] for v in vs])
            for v, gg in zip(vs, gv):
                if deck - RAMP_GRADE * abs(v - s_end) <= gg + 0.05:
                    return max(10.0, abs(v - s_end))
            return min(ramp_max, max(10.0, (deck - min(hA, hB)) / RAMP_GRADE))
        rA = ramp_len(a, -1)
        rB = ramp_len(b, 1)
        s0, s1 = max(0.0, a - rA), min(L, b + rB)
        n = max(2, int(math.ceil((s1 - s0) / STEP)))
        ss = [s0 + (s1 - s0) * k / n for k in range(n + 1)]
        pts = [line.interpolate(v).coords[0] for v in ss]
        g = self.dem(pts)
        hs, on = [], []
        g = list(map(float, g))
        for v, gv in zip(ss, g):
            if v < a:
                h = max(float(gv), deck - RAMP_GRADE * (a - v))
                on.append(0)
            elif v > b:
                h = max(float(gv), deck - RAMP_GRADE * (v - b))
                on.append(0)
            else:
                h = deck
                on.append(1)
            hs.append(round(h, 2))
        # a ramp cut short by the end of the line still lands on the ground (steeper last stretch, never a step)
        exB, exA = hs[-1] - g[-1], hs[0] - g[0]
        for k, v in enumerate(ss):
            if v > b and exB > 0.05:
                hs[k] = round(max(g[k], hs[k] - exB * (v - b) / max(1e-6, s1 - b)), 2)
            elif v < a and exA > 0.05:
                hs[k] = round(max(g[k], hs[k] - exA * (a - v) / max(1e-6, a - s0)), 2)
        span = b - a
        piers = []
        if span > PIER_MAX:
            k = int(math.ceil(span / PIER_MAX))
            for j in range(1, k):
                e, nn = line.interpolate(a + span * j / k).coords[0]
                piers.append([round(e, 1), round(nn, 1)])
        mid = line.interpolate((a + b) / 2)
        src = "inferred"
        if why == "osm":
            src = "osm"
            oid, t = ex
            name = t.get("bridge:name") or t.get("name") or name
        else:
            best = None
            for e, nn, p in self.nbi:
                d = math.hypot(e - mid.x, nn - mid.y)
                if d < 40 and (best is None or d < best[0]):
                    best = (d, p)
            if best:
                src = "nbi"
                p = best[1]
                width = max(width, float(p.get("deck_width") or 0) or width)
                name = f"{(p.get('facility_c') or '').strip().title()} over {(p.get('features_d') or '').strip().title()}"
        flat = []
        for e, nn in pts:
            flat += [round(e, 1), round(nn, 1)]
        return {"k": kind, "src": src, "why": why, "name": name, "w": round(width, 1), "c": flat, "h": hs, "d": on,
                "piers": piers, "span": round(span, 1), "mid": [mid.x, mid.y],
                "_gen": (line, a, b, why, ex, kind, name, width)}

    def run(self):
        from shapely.geometry import LineString
        out = []
        for f in C.load_geojson("county-roads")["features"]:
            p = f["properties"]
            name = (p.get("street") or "").strip().title()
            for line in lines_of(f["geometry"]):
                m = to_m(line)
                if len(m) < 2:
                    continue
                ls = LineString(m)
                for a, b, why, ex in self.spans(ls, "road"):
                    out.append(self.deck(ls, a, b, why, ex, "road", name, road_width(p.get("speed")) + 1.0))
        for f in C.load_geojson("railroad")["features"]:
            for line in lines_of(f["geometry"]):
                m = to_m(line)
                if len(m) < 2:
                    continue
                ls = LineString(m)
                for a, b, why, ex in self.spans(ls, "rail"):
                    out.append(self.deck(ls, a, b, why, ex, "rail", "Railroad", 5.0))
        return out


def main():
    t0 = time.time()
    B = Bridges()
    decks = B.run()
    # grade separations (road over road / rail, rail over road): decks with clearance, cuts for the lower line
    import crossings
    import gradesep
    X = crossings.Crossings(S=B.S)
    recs = X.run()
    cuts, gstats = gradesep.apply(B, decks, X, recs)
    bins = defaultdict(list)
    for d in decks:
        d.pop("_gen", None)
        lat, lng = C.from_enu(*d.pop("mid"))
        bins[C.latlng_to_tile(lat, lng, Z)].append(d)
    cbins = defaultdict(list)
    for cu in cuts:
        lat, lng = C.from_enu(*cu["at"])
        cbins[C.latlng_to_tile(lat, lng, Z)].append(cu)
    C.write_json(os.path.join(C.DATA, "grade-cuts.json"), {"cuts": cuts})
    root = os.path.join(C.TILES, "brg")
    nbytes = 0
    for (x, y) in sorted(set(bins) | set(cbins)):
        ds = bins.get((x, y), [])
        doc = {"z": Z, "x": x, "y": y, "bridges": ds}
        if cbins.get((x, y)):
            doc["cuts"] = cbins[(x, y)]
        b = json.dumps(doc, separators=(",", ":")).encode()
        C.write_bytes(os.path.join(root, str(Z), str(x), f"{y}.json"), b)
        nbytes += len(b)
    cnt = Counter((d["k"], d["src"], d["why"]) for d in decks)
    info = {"decks": len(decks), "by_kind_src_why": {f"{k}/{s}/{w}": n for (k, s, w), n in sorted(cnt.items())},
            "inferred": sum(1 for d in decks if d["src"] == "inferred"), "with_piers": sum(1 for d in decks if d["piers"]),
            "tiles": len(set(bins) | set(cbins)), "bytes": nbytes, **dict(B.stats), "grade_separation": gstats,
            "seconds": round(time.time() - t0, 1)}
    C.write_json(os.path.join(C.DATA, "bridges-build.json"), info)
    print(json.dumps(info, indent=1))


if __name__ == "__main__":
    main()
