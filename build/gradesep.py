"""Grade separations: decks where a road crosses over a road or the railroad, or the railroad over a road, with the
lower line passing UNDER with real clearance. Called from build/bridges.py after the water / OSM decks are made.

For every crossing that build/crossings.py classifies as grade-separated (OSM bridge / layer tags, an FHWA NBI point
naming the line underneath, an FRA crossing "RR Under" / "RR Over"):
- the upper line gets a deck over the lower one (an existing OSM / water deck is reused, extended so its deck proper
  covers the lower corridor, and raised if needed; otherwise a new deck along the upper line, source "nbi" / "fra";
  geometry we had to guess is labelled inferred);
- the lower line keeps its own grade (interpolated from its profile 12-45 m each side: the bare-earth DEM sometimes
  keeps the upper road's fill across the gap, a hump the lower road would climb) and is cut down where the clearance
  needs it: a terrain cut along the lower corridor (record in `cuts`, applied to the terrain tiles by
  build/terrain_cuts.py, and for rail also to the train's route heights in the client);
- clearance (deck underside to the lower surface): road under a road bridge 4.6 m (15 ft; 4.9 m / 16 ft under an
  interstate), road under a rail bridge 4.3 m (14 ft), rail under a road bridge 7.0 m (23 ft). Rail is never raised
  (track grades are flat); a road deck is raised up to 2.5 m and the rest is cut from the lower road;
- piers stand outside the lower corridor (one each side), never in the lower roadway or on the track.
Record additions on a deck: "gs": [{"lower", "lk" (road|rail), "clr" m, "cut" m, "raise" m, "how": [...]}].
"""
import math

ROAD_CLR, ROAD_CLR_INTERSTATE, UNDER_RAIL_CLR, RAIL_CLR = 4.6, 4.9, 4.3, 7.0
SLAB = {"road": 1.0, "rail": 1.5}
MAX_RAISE = 2.5
CUT_GRADE = 0.06          # cut ramps back up to the natural ground at 6 %
LOCAL_R = 160.0           # metres of line either side of the crossing used for local decks / cuts
RAMP_MAX = 160.0          # approach ramps of a raised grade-separation deck may run this long (5 % grade)


def lower_half_width(lo):
    if lo["kind"] == "rail":
        return 3.5
    sp = lo.get("speed") or 25
    return 6.0 if sp >= 55 else 5.0 if sp >= 45 else 4.5 if sp >= 35 else 3.8


def is_interstate(name):
    n = (name or "").upper()
    return n.startswith("INTERSTATE") or n.startswith("I-") or n.startswith("I ")


def local_line(X, th, R=LOCAL_R, step=4.0):
    """LineString through the crossing along a through-line (two arms), R metres each way; s of the crossing"""
    from shapely.geometry import LineString
    (i0, s0, g0, _), (i1, s1, g1, _) = th
    back, fwd = [], []
    d = step
    while d <= R:
        p = X.walk(i0, s0, g0, d)
        if p is None:
            break
        back.append(p)
        d += step
    d = step
    while d <= R:
        p = X.walk(i1, s1, g1, d)
        if p is None:
            break
        fwd.append(p)
        d += step
    here = X.lines[i0]["line"].interpolate(s0).coords[0]
    pts = list(reversed(back)) + [here] + fwd
    if len(pts) < 3:
        return None, None
    return LineString(pts), len(back) * step


def deck_at(d, e, n):
    """(height, on deck proper, index, |dir|) where a deck record passes over (e, n), else None"""
    c = d["c"]
    best = None
    for k in range(len(c) // 2 - 1):
        ax, ay, bx, by = c[2 * k], c[2 * k + 1], c[2 * k + 2], c[2 * k + 3]
        dx, dy = bx - ax, by - ay
        L2 = dx * dx + dy * dy or 1.0
        u = max(0.0, min(1.0, ((e - ax) * dx + (n - ay) * dy) / L2))
        dist = math.hypot(e - ax - dx * u, n - ay - dy * u)
        if dist <= d["w"] / 2 + 2.0 and (best is None or dist < best[3]):
            h = d["h"][k] + (d["h"][k + 1] - d["h"][k]) * u
            best = (h, bool(d["d"][k] and d["d"][k + 1]), k, dist, (dx / math.sqrt(L2), dy / math.sqrt(L2)))
    return best


def absorb(decks, ul, na, nb, kind, skip=None):
    """decks of the same kind lying along the local line ul whose deck proper overlaps [na - 40, nb + 40] are merged
    into the span (removed from `decks`); returns the widened (na, nb) and how many were absorbed"""
    from shapely.geometry import Point
    gone = []
    for d in decks:
        if d is skip or d["k"] != kind:
            continue
        c = d["c"]
        ss = []
        for k in range(len(c) // 2):
            if not d["d"][k]:
                continue
            p = Point(c[2 * k], c[2 * k + 1])
            if ul.distance(p) > d["w"] / 2 + 3:
                ss = None
                break
            ss.append(ul.project(p))
        if not ss:
            continue
        lo, hi = min(ss), max(ss)
        if hi >= na - 40 and lo <= nb + 40:
            na, nb = min(na, lo), max(nb, hi)
            gone.append(d)
    for d in gone:
        decks.remove(d)
    return na, nb, len(gone)


def apply(B, decks, X, recs):
    """B: bridges.Bridges, decks: list of deck dicts (with "_gen"), X: crossings.Crossings, recs: classified
    crossings (with "_upper"/"_lower"). Mutates decks; returns (cuts, stats)."""
    from shapely.geometry import Point
    stats = {"grade_separations": 0, "decks_reused": 0, "decks_new": 0, "decks_raised": 0, "decks_extended": 0,
             "cuts": 0, "rail_cuts": 0, "by_type": {}}
    cuts = []
    for r in recs:
        if not r.get("upper") or "_upper" not in r or r["how"] == ["dem"]:
            continue        # unrecorded (DEM-only) candidates go to the review list, not into the world
        (tu, U), (tl, Lo) = r["_upper"], r["_lower"]
        e, n = r["e"], r["n"]
        h_lo = (r["a"]["h"] if r["upper"] == "b" else r["b"]["h"])
        h_up_prof = (r["a"]["h"] if r["upper"] == "a" else r["b"]["h"])
        h0 = r["h0"]
        if h_lo is None:
            h_lo = h0
        typ = f'{U["kind"]} over {Lo["kind"]}'
        stats["grade_separations"] += 1
        stats["by_type"][typ] = stats["by_type"].get(typ, 0) + 1
        hw = lower_half_width(Lo)
        need_half = hw + 3.0              # deck proper must cover the lower corridor plus a little
        clr = RAIL_CLR if Lo["kind"] == "rail" else UNDER_RAIL_CLR if U["kind"] == "rail" else (
            ROAD_CLR_INTERSTATE if is_interstate(Lo["name"]) or is_interstate(U["name"]) else ROAD_CLR)
        slab = SLAB[U["kind"]]
        uline, us = local_line(X, tu)
        lline, ls = local_line(X, tl)
        if uline is None or lline is None:
            continue
        # existing deck along the upper line here?
        hit = None
        ux, uy = X._heading(tu[0][0], tu[0][1], tu[0][2])
        for d in decks:
            if d["k"] != U["kind"]:
                continue
            q = deck_at(d, e, n)
            if q and abs(q[4][0] * ux + q[4][1] * uy) > 0.8:
                if hit is None or q[3] < hit[1][3]:
                    hit = (d, q)
        h_up = hit[1][0] if hit else (h_up_prof if h_up_prof is not None else h0) + 0.3
        if Lo["kind"] == "rail":
            h_lo = max(h_lo, h0)        # the train rides its smoothed DEM profile: clear the hump too; rail is never cut
        deficit = (h_lo + clr + slab) - h_up
        raise_m = cut_m = 0.0
        if deficit > 0:
            if U["kind"] == "rail":
                cut_m = deficit
            elif Lo["kind"] == "rail":
                raise_m = deficit
            else:
                raise_m = min(deficit, MAX_RAISE)
                cut_m = deficit - raise_m
        deck_h = h_up + raise_m
        gs = {"lower": Lo["name"], "lk": Lo["kind"], "how": r["how"], "raise": round(raise_m, 2), "cut": round(cut_m, 2)}
        target = None
        if hit:
            d, q = hit
            line, a, b = d["_gen"][:3]
            s = line.project(Point(e, n))
            if a <= s - need_half and s + need_half <= b and raise_m <= 0.05:
                stats["decks_reused"] += 1
                target = d
        if hit and target is None:
            d, q = hit
            line, a, b, why, ex, kind, name, width = d["_gen"]
            pa, pb = line.interpolate(a), line.interpolate(b)
            R = max(LOCAL_R, Point(e, n).distance(pa) + 200, Point(e, n).distance(pb) + 200)
            ul, us2 = local_line(X, tu, R)
            sa, sb = sorted((ul.project(pa), ul.project(pb)))
            na, nb = min(sa, us2 - need_half), max(sb, us2 + need_half)
            na, nb, absorbed = absorb(decks, ul, na, nb, U["kind"], skip=d)
            nd = B.deck(ul, max(0.0, na), min(ul.length, nb), why, ex, kind, name, width, min_deck=deck_h, ramp_max=RAMP_MAX)
            nd["gs"] = d.get("gs", [])
            nd["src"] = d["src"] if d["src"] != "inferred" else nd["src"]
            d.clear()
            d.update(nd)
            stats["decks_extended"] += int(na < sa - 0.5 or nb > sb + 0.5)
            stats["decks_raised"] += int(raise_m > 0.05)
            stats["decks_absorbed"] = stats.get("decks_absorbed", 0) + absorbed
            target = d
        elif not hit:
            src_how = "osm" if "osm" in r["how"] else "nbi" if "nbi" in r["how"] else "fra" if "fra" in r["how"] else "dem"
            span = need_half
            nbi = r.get("nbi")
            if nbi and nbi.get("max_span_m"):
                span = max(span, float(nbi["max_span_m"]) / 2)
            width = (float(nbi["deck_width_m"]) if nbi and nbi.get("deck_width_m") else 0.0) or (
                5.0 if U["kind"] == "rail" else lower_half_width(U) * 2 + 1.0)
            name = U["name"].title() if U["kind"] == "road" else "Railroad"
            ul, us2 = local_line(X, tu, LOCAL_R + 100)
            na, nb, absorbed = absorb(decks, ul, us2 - span, us2 + span, U["kind"])
            target = B.deck(ul, max(0.0, na), min(ul.length, nb), "gsep", None, U["kind"], name, width,
                            min_deck=deck_h, ramp_max=RAMP_MAX)
            if target["src"] == "inferred":
                target["src"] = {"osm": "osm", "nbi": "nbi", "fra": "fra"}.get(src_how, "inferred")
            target["inferred_geom"] = 1
            target["gs"] = []
            decks.append(target)
            stats["decks_new"] += 1
            stats["decks_absorbed"] = stats.get("decks_absorbed", 0) + absorbed
        # deck height over the crossing after the changes
        q = deck_at(target, e, n)
        top = q[0] if q else deck_h
        # lower surface: its own grade, cut by cut_m, and never above what the clearance allows
        lo_target = min(h_lo - cut_m, top - slab - clr)
        gs["clr"] = round(top - slab - lo_target, 2)
        if raise_m > 0.05 or cut_m > 0.05:
            target["inferred_geom"] = 1       # heights we changed to make the clearance work are a guess
        target.setdefault("gs", []).append(gs)
        if not target.get("name") or target["name"] in ("Railroad",):
            pass
        # piers: none in the lower corridor; one each side of it under the deck proper
        keep = []
        for pe, pn in target.get("piers", []):
            if lline.distance(Point(pe, pn)) > hw + 1.5:
                keep.append([pe, pn])
        tl_line = target["_gen"][0]
        s_x = tl_line.project(Point(e, n))
        # direction cosine between the lines: offset along the deck to clear the lower corridor by hw + 2 m
        lx, ly = X._heading(tl[0][0], tl[0][1], tl[0][2])
        tx, ty = (q[4] if q else (ux, uy))
        sin = abs(tx * ly - ty * lx) or 1.0
        off = (hw + 2.0) / sin
        a0, b0 = target["_gen"][1], target["_gen"][2]
        for sg in (-1, 1):
            sp = s_x + sg * off
            if a0 + 1 < sp < b0 - 1:
                pe, pn = tl_line.interpolate(sp).coords[0]
                if all(math.hypot(pe - k[0], pn - k[1]) > 6 for k in keep):
                    keep.append([round(pe, 1), round(pn, 1)])
        target["piers"] = keep
        # cut along the lower line where its ground stands above the target profile
        flat = (target["w"] / 2 + 3.0) / sin
        ss, hs = [], []
        prof = lline.length
        for k in range(int(prof // 2) + 1):
            sv = k * 2.0
            dd = abs(sv - ls)
            if dd > LOCAL_R:
                continue
            ss.append(sv)
            hs.append(lo_target + max(0.0, dd - flat) * CUT_GRADE)
        pts = [lline.interpolate(v).coords[0] for v in ss]
        g = B.dem(pts)
        keep_i = [k for k in range(len(ss)) if g[k] > hs[k] + 0.15] if Lo["kind"] == "road" else []
        if keep_i:
            k0, k1 = keep_i[0], keep_i[-1]
            c, h = [], []
            for k in range(k0, k1 + 1):
                c += [round(pts[k][0], 1), round(pts[k][1], 1)]
                h.append(round(min(float(g[k]), hs[k]), 2))
            cuts.append({"k": Lo["kind"], "name": Lo["name"], "c": c, "h": h, "hw": round(hw + 1.0, 1),
                         "depth": round(float(max(g[k] - hs[k] for k in keep_i)), 2), "at": [e, n]})
            stats["cuts"] += 1
            stats["rail_cuts"] += int(Lo["kind"] == "rail")
            gs["cut_depth"] = cuts[-1]["depth"]
        if Lo["kind"] == "rail":
            gs["rail_h"] = round(lo_target, 2)
    return cuts, stats
