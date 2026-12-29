"""Unrecorded-bridge finder: crossings whose ground profiles say one line passes over the other, but no dataset says so.

    COUNTY_SIM_DATA=<data> COUNTY_SIM_SOURCES=<data>/sources .venv/bin/python build/bridge_review.py [out.json]

Default output: <data>/bridges-review.json (private review list; nothing here goes into the tiles).
For every road/road and road/rail crossing inside the county (build/crossings.py): the two lines' own USGS 3DEP
profiles are interpolated across the crossing (12-45 m each side); where one stands more than SEP_M (4 m, 13 ft)
above the other, the DEM at the crossing follows the lower one, and there is no OSM bridge / layer tag, no FHWA NBI
point naming the line underneath and no FRA crossing record, the crossing is a candidate. A second list ("near")
keeps 2.5-4 m differences that pass the same test, and a third ("recorded, not modelled") lists NBI grade
separations and FRA grade-separated crossings that matched no crossing of two lines we draw (private roads, ramps
missing from the county centrelines), so the data gaps are visible too.
"""
import json
import math
import os
import re
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C  # noqa: E402
import crossings as X  # noqa: E402

NEAR_M = 2.5


def main():
    t0 = time.time()
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(C.DATA, "bridges-review.json")
    from shapely.geometry import Point
    xs = X.Crossings()
    recs = xs.run()
    county = C.county_polygon()
    inside = lambda e, n: county.contains(Point(*reversed(C.from_enu(e, n))))    # boundary is lng/lat
    recs = [r for r in recs if inside(r["e"], r["n"])]
    cands, near = [], []
    for r in recs:
        r.pop("_upper", None), r.pop("_lower", None)
        lat, lng = C.from_enu(r["e"], r["n"])
        r["lat"], r["lng"] = round(lat, 6), round(lng, 6)
        if r["how"] == ["dem"]:
            cands.append(r)
        elif not r["how"] and not r["at_grade"] and r["diff"] is not None and abs(r["diff"]) > NEAR_M:
            lo_h = r["b"]["h"] if r["diff"] > 0 else r["a"]["h"]
            hi_h = r["a"]["h"] if r["diff"] > 0 else r["b"]["h"]
            if abs(r["h0"] - lo_h) < 1.5 and hi_h - r["h0"] > NEAR_M:
                near.append(r)
    # recorded grade separations that matched no drawn crossing
    used_nbi = {r["nbi"]["id"] for r in recs if r.get("nbi")}
    used_fra = {r["fra"]["id"] for r in recs if r.get("fra")}
    unmatched = []
    water = re.compile(r"RIVER|CREEK|\bRUN\b|BRANCH|STREAM|TRIB|POND|LAKE|DRAIN|SPRING|MARSH|BROOK", re.I)
    road_or_rail = re.compile(r"\b(RT|RTE|ROUTE|I-?\d|US|SR|RD|ROAD|ST|AVE|LN|HWY|RR|RAIL|RWY|RAILWAY|RAILROAD|NS)\b", re.I)
    for e, n, p in xs.nbi:
        sid = (p.get("structure_") or "").lstrip("0")
        feat = p.get("features_d") or ""
        if sid in used_nbi or not inside(e, n) or not road_or_rail.search(feat):
            continue
        if water.search(feat) and not re.search(r"&|\bAND\b", feat):
            continue
        lat, lng = C.from_enu(e, n)
        unmatched.append({"src": "nbi", "id": sid, "carries": p.get("facility_c"), "crosses": feat,
                          "lat": round(lat, 6), "lng": round(lng, 6)})
    for e, n, p in xs.fra:
        if p.get("crossingposition") in ("RR Under", "RR Over") and p.get("crossingid") not in used_fra and inside(e, n):
            lat, lng = C.from_enu(e, n)
            unmatched.append({"src": "fra", "id": p.get("crossingid"), "position": p.get("crossingposition"),
                              "street": p.get("street"), "closed": p.get("crossingclosed"), "lat": round(lat, 6), "lng": round(lng, 6)})
    cands.sort(key=lambda r: -abs(r["diff"]))
    near.sort(key=lambda r: -abs(r["diff"]))
    summary = {"crossings_checked": len(recs), "candidates_over_4m": len(cands), "near_2_5_to_4m": len(near),
               "recorded_not_modelled": len(unmatched),
               "recorded_grade_separations": sum(1 for r in recs if r["how"] and r["how"] != ["dem"]),
               "fra_at_grade": sum(1 for r in recs if r["at_grade"]), "seconds": round(time.time() - t0, 1)}
    doc = {"about": "Possible bridges nobody recorded (build/bridge_review.py): road/road and road/rail crossings where one "
                    f"line's USGS 3DEP ground profile stands more than {X.SEP_M} m ({X.SEP_M * 3.28084:.0f} ft) above the other's "
                    "with no OSM bridge/layer tag, no FHWA NBI point naming the line underneath and no FRA grade-separated "
                    "crossing. diff = line a minus line b (metres, interpolated at the crossing from 12-45 m each side); "
                    "h0 = DEM at the crossing; upper = the line the DEM suggests is on top. Not used in the tiles.",
           "summary": summary, "candidates": cands, "near": near, "recorded_not_modelled": unmatched}
    C.write_bytes(out, json.dumps(doc, indent=1).encode())
    print(json.dumps(summary, indent=1))


if __name__ == "__main__":
    main()
