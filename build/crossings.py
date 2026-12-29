"""Road/road and road/rail crossings: which one is on top, from the data and from the ground profiles.

Used by build/bridges.py (grade-separation decks) and on its own as the unrecorded-bridge finder:

    COUNTY_SIM_DATA=<data> COUNTY_SIM_SOURCES=<data>/sources .venv/bin/python build/crossings.py [review.json]

The USGS 3DEP DEM is bare earth: bridge decks are removed, but the approach embankments are ground. So where one
line crosses another on a bridge, its own profile a little way off the crossing (12-45 m each side) stands well
above the other line's profile there. Each crossing of two lines (county E911 road centrelines, rail lines) gets:
- the height each line would have at the crossing, interpolated from its own profile on both sides (`ha`, `hb`)
  and the DEM at the crossing itself (`h0`);
- the evidence that a bridge is recorded: an OSM bridge way along either line (bridge=* / layer), an FHWA NBI point
  within 60 m whose "features intersected" names the other line, or an FRA crossing within 40 m whose position is
  "RR Under" (road over rail) or "RR Over" (rail over road). "At Grade" FRA crossings are level crossings.
Only lines that run straight THROUGH the point count (a T junction is not a crossing): E911 centrelines are split at
every junction, so each line is followed through the node into the piece that carries straight on.
A crossing is a grade separation when it is recorded, or when one line's own profile stands more than SEP_M above
the other's with the DEM at the crossing following the lower one (unrecorded: build/bridge_review.py lists them).
"""
import gzip
import json
import math
import os
import re
import sys
import time
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C  # noqa: E402

SOURCES = C.env_path("COUNTY_SIM_SOURCES", os.path.join(C.DATA, "sources"))
SEP_M = 4.0              # profile difference that suggests one line is on a bridge over the other
NEAR = (12.0, 45.0)      # metres each side of the crossing used for a line's own profile
ROUTE_RE = re.compile(r"\b(?:RTE?\.?|ROUTES?|SR|US|I)[ -]?(\d{2,3})\b")


def to_m(coords):
    return [C.enu(c[1], c[0]) for c in coords]


def lines_of(geom):
    if geom["type"] == "LineString":
        return [geom["coordinates"]]
    if geom["type"] == "MultiLineString":
        return geom["coordinates"]
    return []


def norm_name(s):
    s = (s or "").upper()
    s = re.sub(r"\bINTERSTATE\b", "I", s)
    s = re.sub(r"\b(ROAD|RD|STREET|ST|AVENUE|AVE|DRIVE|DR|LANE|LN|HIGHWAY|HWY|PIKE|PK|NORTH|SOUTH|N|S|E|W|EBL|WBL|NBL|SBL)\b", " ", s)
    return " ".join(re.sub(r"[^A-Z0-9 ]", " ", s).split())


def route_nums(s):
    s = (s or "").upper().replace("I-", "I ")
    return set(ROUTE_RE.findall(s))


class Crossings:
    def __init__(self, S=None):
        from shapely.geometry import LineString
        from shapely.strtree import STRtree
        self.S = S or C.Surface()
        self.lines = []          # {"kind", "name", "route", "line", "verts"}
        for f in C.load_geojson("county-roads")["features"]:
            p = f["properties"]
            for part in lines_of(f["geometry"]):
                m = to_m(part)
                if len(m) >= 2:
                    self.lines.append({"kind": "road", "name": (p.get("street") or "").strip(), "route": p.get("routenum"),
                                       "speed": p.get("speed"), "line": LineString(m)})
        for f in C.load_geojson("railroad")["features"]:
            for part in lines_of(f["geometry"]):
                m = to_m(part)
                if len(m) >= 2:
                    self.lines.append({"kind": "rail", "name": "Railroad", "route": None, "speed": None, "line": LineString(m)})
        self.tree = STRtree([x["line"] for x in self.lines])
        self.nbi = []
        for f in C.load_geojson("nbi-bridges")["features"]:
            lng, lat = f["geometry"]["coordinates"][:2]
            self.nbi.append((*C.enu(lat, lng), f["properties"]))
        self.fra = []
        p = os.path.join(SOURCES, "fra-crossings", "norm.geojson.gz")
        if os.path.exists(p):
            with gzip.open(p, "rt") as fh:
                for f in json.load(fh)["features"]:
                    if f.get("geometry"):
                        lng, lat = f["geometry"]["coordinates"][:2]
                        self.fra.append((*C.enu(lat, lng), f["properties"]))
        self.osm = []            # (LineString, tags, id) for highway/railway ways tagged bridge or layer != 0
        p = os.path.join(SOURCES, "osm-3d", "overpass-3d.json.gz")
        if os.path.exists(p):
            with gzip.open(p, "rt") as fh:
                d = json.load(fh)
            for el in d["elements"]:
                t = el.get("tags", {})
                if el["type"] != "way" or "geometry" not in el or not (t.get("highway") or t.get("railway")):
                    continue
                if t.get("bridge") in (None, "no") and t.get("tunnel") in (None, "no") and t.get("layer") in (None, "0"):
                    continue
                m = [C.enu(g["lat"], g["lon"]) for g in el["geometry"] if g]
                if len(m) >= 2:
                    self.osm.append((LineString(m), t, el["id"]))
        self.otree = STRtree([o[0] for o in self.osm]) if self.osm else None

    def dem(self, pts):
        import numpy as np
        lat, lng = zip(*[C.from_enu(e, n) for e, n in pts])
        return np.asarray(self.S.sample(np.array(lat), np.array(lng)), dtype=float)

    def osm_layer(self, line, pt, kind):
        """OSM bridge / tunnel / layer tags of a way that follows `line` through `pt` (dict or None)"""
        if self.otree is None:
            return None
        best = None
        for i in self.otree.query(pt.buffer(8)):
            ol, t, oid = self.osm[i]
            if (kind == "road") != bool(t.get("highway")):
                continue
            if ol.distance(pt) > 8:
                continue
            # the way must run along the line here
            s = ol.project(pt)
            a = ol.interpolate(max(0, s - 4)).coords[0]
            b = ol.interpolate(min(ol.length, s + 4)).coords[0]
            sl = line.project(pt)
            c = line.interpolate(max(0, sl - 4)).coords[0]
            d = line.interpolate(min(line.length, sl + 4)).coords[0]
            u = (b[0] - a[0], b[1] - a[1])
            v = (d[0] - c[0], d[1] - c[1])
            nu, nv = math.hypot(*u) or 1, math.hypot(*v) or 1
            if abs(u[0] * v[0] + u[1] * v[1]) / (nu * nv) < 0.8:
                continue
            try:
                layer = int(str(t.get("layer", "0")).split(";")[0])
            except ValueError:
                layer = 0
            rec = {"id": oid, "bridge": t.get("bridge") not in (None, "no"), "tunnel": t.get("tunnel") not in (None, "no"),
                   "layer": layer, "name": t.get("name") or t.get("ref") or ""}
            if best is None or (rec["bridge"], rec["layer"]) > (best["bridge"], best["layer"]):
                best = rec
        return best

    def nbi_over(self, e, n, A, B):
        """NBI point within 60 m that says one line carries over the other: (upper 'a'|'b', props) or None"""
        best = None
        for x, y, p in self.nbi:
            dd = math.hypot(x - e, y - n)
            if dd > 60:
                continue
            fac, feat = p.get("facility_c") or "", p.get("features_d") or ""
            for upper, lo in (("a", B), ("b", A)):
                hi = A if upper == "a" else B
                if lo["kind"] == "rail":
                    hit = bool(re.search(r"\b(RR|RAIL|RWY|RAILWAY|RAILROAD|NS|CSX|N&W)\b", feat.upper()))
                else:
                    nm = norm_name(lo["name"])
                    rn = route_nums(lo["name"]) | ({str(lo["route"])} if lo.get("route") else set())
                    hit = bool(nm and len(nm) >= 3 and nm in norm_name(feat)) or bool(rn & route_nums(feat))
                if not hit or hi["kind"] == "rail":
                    continue
                # and the facility carried should be the upper line (loose: name or route, else accept)
                nm_hi = norm_name(hi["name"])
                rn_hi = route_nums(hi["name"]) | ({str(hi["route"])} if hi.get("route") else set())
                ok_hi = (nm_hi and nm_hi in norm_name(fac)) or (rn_hi & route_nums(fac)) or (not nm_hi)
                score = dd - (30 if ok_hi else 0)
                if best is None or score < best[0]:
                    best = (score, upper, p, dd)
        return (best[1], best[2], best[3]) if best else None

    def fra_at(self, e, n):
        best = None
        for x, y, p in self.fra:
            dd = math.hypot(x - e, y - n)
            if dd <= 40 and (best is None or dd < best[0]):
                best = (dd, p)
        return best

    # ------------------------------------------------ walking the network through nodes
    def _ends_index(self):
        self.ends = {}
        for i, x in enumerate(self.lines):
            c = x["line"].coords
            for end, pt in ((0, c[0]), (1, c[-1])):
                self.ends.setdefault((round(pt[0]), round(pt[1])), []).append((i, end))

    def _heading(self, i, s, sign, d=8.0):
        ln = self.lines[i]["line"]
        a = ln.interpolate(s).coords[0]
        b = ln.interpolate(max(0.0, min(ln.length, s + sign * d))).coords[0]
        L = math.hypot(b[0] - a[0], b[1] - a[1]) or 1.0
        return ((b[0] - a[0]) / L, (b[1] - a[1]) / L)

    def walk(self, i, s, sign, d, hops=6):
        """point d metres from arc length s on line i going sign (+1/-1); continues through nodes into the line that
        carries straight on (same kind, within 40 degrees). None if the line ends first."""
        kind = self.lines[i]["kind"]
        for _ in range(hops):
            ln = self.lines[i]["line"]
            L = ln.length
            t = s + sign * d
            if 0 <= t <= L:
                return ln.interpolate(t).coords[0]
            d -= (L - s) if sign > 0 else s
            hx, hy = self._heading(i, L if sign > 0 else 0.0, -sign)       # pointing back into this line
            hx, hy = -hx, -hy                                                # direction of travel
            end = ln.coords[-1] if sign > 0 else ln.coords[0]
            best = None
            for j, e in self.ends.get((round(end[0]), round(end[1])), []):
                if j == i or self.lines[j]["kind"] != kind:
                    continue
                ln2 = self.lines[j]["line"]
                s2, sg2 = (0.0, 1) if e == 0 else (ln2.length, -1)
                ux, uy = self._heading(j, s2, sg2)
                cos = ux * hx + uy * hy
                same = self.lines[j]["name"] == self.lines[i]["name"]
                if (cos > 0.77 or (same and cos > 0.4)) and (best is None or cos + same > best[0]):
                    best = (cos + same, j, s2, sg2)
            if best is None:
                return None
            _, i, s, sign = best
        return None

    def arms(self, pt):
        """every way out of the point along a line: (line index, s, sign, heading)"""
        out = []
        for i in self.tree.query(pt.buffer(0.5)):
            i = int(i)
            ln = self.lines[i]["line"]
            if ln.distance(pt) > 0.5:
                continue
            s = ln.project(pt)
            for sign in (-1, 1):
                if (sign < 0 and s < 0.5) or (sign > 0 and s > ln.length - 0.5):
                    continue
                out.append((i, s, sign, self._heading(i, s, sign)))
        return out

    def through_lines(self, pt):
        """pairs of arms that continue straight through the point (same kind, headings > 140 degrees apart)"""
        arms = self.arms(pt)
        pairs = []
        for x in range(len(arms)):
            for y in range(x + 1, len(arms)):
                A, B = arms[x], arms[y]
                if self.lines[A[0]]["kind"] != self.lines[B[0]]["kind"]:
                    continue
                cos = A[3][0] * B[3][0] + A[3][1] * B[3][1]
                if cos < -0.77:
                    pairs.append((cos, x, y))
        pairs.sort()
        used, out = set(), []
        for cos, x, y in pairs:
            if x in used or y in used:
                continue
            used.update((x, y))
            out.append((arms[x], arms[y]))
        return out

    def profile(self, th, pt):
        """height of a through line at the point interpolated from both sides (12-45 m out), or None"""
        d0, d1 = NEAR
        side = []
        for (i, s, sign, _) in th:
            ps = [self.walk(i, s, sign, d) for d in (d0, (d0 + d1) / 2, d1)]
            ps = [q for q in ps if q is not None]
            if not ps:
                return None
            side.append(float(self.dem(ps).mean()))
        return sum(side) / 2

    def run(self):
        from shapely.geometry import Point
        self._ends_index()
        pts = {}
        for i, A in enumerate(self.lines):
            for j in self.tree.query(A["line"]):
                j = int(j)
                if j <= i:
                    continue
                B = self.lines[j]
                if A["kind"] == "rail" and B["kind"] == "rail":
                    continue
                x = A["line"].intersection(B["line"])
                for g in getattr(x, "geoms", [x]):
                    if not g.is_empty and g.geom_type == "Point":
                        pts.setdefault((round(g.x), round(g.y)), g)
        out = []
        for pt in pts.values():
            ths = self.through_lines(pt)
            for x in range(len(ths)):
                for y in range(x + 1, len(ths)):
                    ta, tb = ths[x], ths[y]
                    ha, hb = ta[0][3], tb[0][3]
                    if abs(ha[0] * hb[0] + ha[1] * hb[1]) > 0.9:
                        continue        # nearly parallel: not a crossing
                    if self.lines[ta[0][0]]["kind"] == "rail" and self.lines[tb[0][0]]["kind"] == "rail":
                        continue        # track junctions / diamonds
                    out.append(self.classify(ta, tb, pt))
        return out

    def classify(self, ta, tb, pt):
        A, B = self.lines[ta[0][0]], self.lines[tb[0][0]]
        la, lb = A["line"], B["line"]
        ha, hb = self.profile(ta, pt), self.profile(tb, pt)
        h0 = float(self.dem([(pt.x, pt.y)])[0])
        oa = self.osm_layer(la, pt, A["kind"])
        ob = self.osm_layer(lb, pt, B["kind"])
        nb = self.nbi_over(pt.x, pt.y, A, B)
        fr = self.fra_at(pt.x, pt.y) if "rail" in (A["kind"], B["kind"]) else None
        upper, how = None, []
        if oa and oa["bridge"] and not (ob and ob["bridge"]):
            upper, how = "a", how + ["osm"]
        elif ob and ob["bridge"] and not (oa and oa["bridge"]):
            upper, how = "b", how + ["osm"]
        elif oa and ob and oa["layer"] != ob["layer"]:
            upper, how = ("a" if oa["layer"] > ob["layer"] else "b"), how + ["osm-layer"]
        if nb:
            if upper is None:
                upper = nb[0]
            how.append("nbi")
        at_grade = False
        if fr:
            pos = fr[1].get("crossingposition")
            road_up = "a" if A["kind"] == "road" else "b"
            rail_up = "b" if road_up == "a" else "a"
            if pos == "RR Under":
                upper = upper or road_up
                how.append("fra")
            elif pos == "RR Over":
                upper = upper or rail_up
                how.append("fra")
            elif pos == "At Grade":
                at_grade = True
        diff = None if ha is None or hb is None else ha - hb
        # unrecorded: one line's own profile stands SEP_M+ above the other's, and the DEM at the crossing (deck
        # removed) follows the lower line (a saddle or a hillside junction has the DEM between the two)
        if not how and not at_grade and diff is not None and abs(diff) > SEP_M:
            lo_h = hb if diff > 0 else ha
            hi_h = ha if diff > 0 else hb
            if abs(h0 - lo_h) < 1.5 and hi_h - h0 > SEP_M:
                upper = "a" if diff > 0 else "b"
                how = ["dem"]
        U, Lo = (A, B) if upper == "a" else (B, A)
        r2 = lambda v: None if v is None else round(v, 2)
        rec = {"e": round(pt.x, 1), "n": round(pt.y, 1), "a": {"kind": A["kind"], "name": A["name"], "h": r2(ha)},
               "b": {"kind": B["kind"], "name": B["name"], "h": r2(hb)}, "h0": r2(h0), "diff": r2(diff),
               "upper": upper, "how": how, "at_grade": at_grade}
        if nb:
            rec["nbi"] = {"id": (nb[1].get("structure_") or "").lstrip("0"), "carries": nb[1].get("facility_c"),
                          "crosses": nb[1].get("features_d"), "max_span_m": nb[1].get("max_span_l"),
                          "deck_width_m": nb[1].get("deck_width"), "year": nb[1].get("year_built"), "d": round(nb[2], 1)}
        if fr:
            rec["fra"] = {"id": fr[1].get("crossingid"), "position": fr[1].get("crossingposition"), "street": fr[1].get("street"),
                          "d": round(fr[0], 1)}
        for k, o in (("osm_a", oa), ("osm_b", ob)):
            if o:
                rec[k] = o
        if upper:
            rec["upper_kind"], rec["lower_kind"] = U["kind"], Lo["kind"]
            rec["_upper"], rec["_lower"] = (ta, A), (tb, B)
            if upper == "b":
                rec["_upper"], rec["_lower"] = (tb, B), (ta, A)
        return rec


def main():
    """print how the county's crossings classify (the review list is build/bridge_review.py)"""
    t0 = time.time()
    X = Crossings()
    recs = X.run()
    cnt = Counter()
    for r in recs:
        kinds = "/".join(sorted((r["a"]["kind"], r["b"]["kind"])))
        tag = "grade-sep:" + "+".join(r["how"]) if r["upper"] else ("at-grade (FRA)" if r["at_grade"] else "level")
        cnt[f"{kinds} {tag}"] += 1
    print(json.dumps({"crossings": len(recs), "by_type": dict(sorted(cnt.items())), "seconds": round(time.time() - t0, 1)}, indent=1))
    return recs


if __name__ == "__main__":
    main()
