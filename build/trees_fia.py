"""Species mix from USFS Forest Inventory and Analysis (FIA, public domain) for Warren County and its neighbours.

Reads the DataMart subset written by sources/_tools/c3_trees.py (VA PLOT/COND/TREE rows for Warren, Page,
Shenandoah, Rappahannock, Fauquier, Clarke and Frederick counties), keeps live trees >= 1 in. DBH on forested
conditions measured 2010 or later, and sums basal area per acre (0.005454 DIA^2 TPA_UNADJ) per sim species in strata:

  elevation band   low < 305 m (1,000 ft), mid 305-610 m, high > 610 m (2,000 ft)   (PLOT.ELEV, feet)
  moisture         xeric (PHYSCLCD 11-19), mesic (21-29), hydric (31-39)
  group            hard (hardwoods) / soft (softwoods)

Writes build/trees_data/trees_fia.json (small, committed) which build/trees_species.py samples from.
    python3 build/trees_fia.py [<sources dir>]
"""
import csv
import json
import os
import sys
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
SPECIES = json.load(open(os.path.join(HERE, "..", "web", "js", "trees", "species.json")))["species"]
OUT = os.path.join(HERE, "trees_data", "trees_fia.json")


def band(elev_ft):
    m = elev_ft * 0.3048
    return "low" if m < 305 else ("mid" if m < 610 else "high")


def moisture(physcl):
    return "xeric" if physcl < 20 else ("mesic" if physcl < 30 else "hydric")


def main(src):
    d = os.path.join(src, "usfs-fia")
    spmap = {}
    for s in SPECIES:
        for c in s["fia_spcd"]:
            spmap[c] = s["key"]
    soft = {s["key"] for s in SPECIES if s["kind"] == "conifer"}
    plots = {}
    for r in csv.DictReader(open(os.path.join(d, "VA_PLOT_neighbours.csv"), newline="")):
        try:
            plots[r["CN"]] = (float(r["ELEV"]), int(float(r["INVYR"])), int(float(r["COUNTYCD"])))
        except ValueError:
            pass
    conds = {}
    for r in csv.DictReader(open(os.path.join(d, "VA_COND_neighbours.csv"), newline="")):
        if r["COND_STATUS_CD"] != "1" or not r["PHYSCLCD"]:
            continue
        conds[(r["PLT_CN"], r["CONDID"])] = (int(float(r["PHYSCLCD"])), int(float(r["FORTYPCD"] or 0)))
    ba = defaultdict(lambda: defaultdict(float))
    plots_in = defaultdict(set)
    other = defaultdict(float)
    total = 0.0
    for r in csv.DictReader(open(os.path.join(d, "VA_TREE_neighbours.csv"), newline="")):
        if r["STATUSCD"] != "1" or not r["DIA"] or not r["TPA_UNADJ"]:
            continue
        p = plots.get(r["PLT_CN"])
        c = conds.get((r["PLT_CN"], r["CONDID"]))
        if not p or not c or p[1] < 2010:
            continue
        dia = float(r["DIA"])
        if dia < 1:
            continue
        b = 0.005454 * dia * dia * float(r["TPA_UNADJ"])
        total += b
        key = spmap.get(int(float(r["SPCD"])))
        if not key:
            other[int(float(r["SPCD"]))] += b
            continue
        grp = "soft" if key in soft else "hard"
        for k in (f"{band(p[0])}/{moisture(c[0])}/{grp}", f"{band(p[0])}/*/{grp}", f"*/{moisture(c[0])}/{grp}",
                  f"*/*/{grp}", "warren/*/" + grp if p[2] == 187 else None):
            if k:
                ba[k][key] += b
                plots_in[k].add(r["PLT_CN"])
    strata = {}
    for k, m in sorted(ba.items()):
        t = sum(m.values())
        strata[k] = {"plots": len(plots_in[k]), "ba_ft2_per_ac_sum": round(t, 1),
                     "w": {s: round(v / t, 4) for s, v in sorted(m.items(), key=lambda kv: -kv[1]) if v / t >= 0.002}}
    mapped = total - sum(other.values())
    doc = {"format": "county-sim/trees-fia@1",
           "source": "USDA Forest Service FIA DataMart CSV (VA_PLOT, VA_COND, VA_TREE), Warren + 6 neighbouring counties, "
                     "inventory years >= 2010, live trees >= 1 in. DBH, forested conditions; basal-area weights",
           "license": "Public domain (USDA Forest Service)", "url": "https://apps.fs.usda.gov/fia/datamart/",
           "basal_area_mapped_share": round(mapped / total, 3),
           "top_unmapped_spcd": [[c, round(v / total, 4)] for c, v in sorted(other.items(), key=lambda kv: -kv[1])[:12]],
           "strata": strata}
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    json.dump(doc, open(OUT, "w"), indent=1)
    print("mapped share", doc["basal_area_mapped_share"], "strata", len(strata))
    for k in ("*/*/hard", "*/*/soft", "high/xeric/hard", "low/hydric/hard", "warren/*/hard"):
        if k in strata:
            print(k, strata[k]["plots"], list(strata[k]["w"].items())[:8])
    print("unmapped", doc["top_unmapped_spcd"])


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser(
        os.environ.get("COUNTY_SIM_SOURCES", "data/sources")))
