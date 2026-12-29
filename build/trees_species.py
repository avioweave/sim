"""Species assignment for procedurally placed trees (pure Python, unit tested in tests/test_trees.py).

Inputs per tree (all from open data): CDL / NLCD-style land class, elevation, slope, aspect, topographic position
(height above the 300 m neighbourhood mean), distance to the nearest NHD stream, and whether it stands in a yard
(near a small building). Weights come from FIA basal area (build/trees_data/trees_fia.json) by elevation band, moisture
class and hardwood/softwood group; habitat rules (approximations, documented in docs/TREES.md) then adjust them:

  river corridors (< 40 m from an NHD flowline / area): sycamore, silver maple, boxelder, red maple, black walnut
  dry ridges (xeric): chestnut oak, scarlet oak, pitch / Virginia pine (FIA xeric strata already carry these)
  coves and north slopes (mesic, low TPI): tulip poplar, sugar maple, beech, hemlock
  old fields / hedgerows (tree outside a forest class): red cedar, Virginia pine, black locust, black cherry, sassafras
  yards and streets (near a home): planted mix (Callery pear, crape myrtle, Norway spruce, Leyland cypress) + natives
"""
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
SPECIES = json.load(open(os.path.join(HERE, "..", "web", "js", "trees", "species.json")))["species"]
BY_KEY = {s["key"]: s for s in SPECIES}
ID = {s["key"]: s["id"] for s in SPECIES}
CONIFERS = {s["key"] for s in SPECIES if s["kind"] == "conifer"}
_FIA = None

# land classes (USDA NASS CDL codes, which follow NLCD for non-crop classes)
DECID, EVERGREEN, MIXED, WOODY_WET = 141, 142, 143, 190
DEVELOPED = (121, 122, 123, 124)
XMAS = 70

RIVER = {"sycamore": 0.30, "silver_maple": 0.20, "boxelder": 0.14, "red_maple": 0.12, "black_walnut": 0.08,
         "tulip_poplar": 0.06, "white_ash": 0.04, "black_cherry": 0.03, "red_oak": 0.03}
FIELD_EDGE = {"red_cedar": 0.26, "virginia_pine": 0.12, "black_locust": 0.14, "black_cherry": 0.12, "sassafras": 0.08,
              "black_walnut": 0.08, "red_maple": 0.06, "white_oak": 0.05, "tulip_poplar": 0.05, "pignut": 0.04}
YARD = {"red_maple": 0.12, "callery_pear": 0.09, "crape_myrtle": 0.09, "white_pine": 0.09, "norway_spruce": 0.08,
        "leyland": 0.07, "dogwood": 0.08, "redbud": 0.05, "sugar_maple": 0.05, "white_oak": 0.04, "red_oak": 0.04,
        "tulip_poplar": 0.04, "black_cherry": 0.03, "silver_maple": 0.03, "red_cedar": 0.04, "black_walnut": 0.02}
STREET_TOWN = {"callery_pear": 0.22, "red_maple": 0.2, "crape_myrtle": 0.16, "red_oak": 0.1, "sugar_maple": 0.08,
               "white_pine": 0.06, "redbud": 0.06, "dogwood": 0.06, "norway_spruce": 0.03, "leyland": 0.03}
UNDERSTORY = {"dogwood": 0.6, "redbud": 0.25, "sassafras": 0.15}


def fia():
    global _FIA
    if _FIA is None:
        _FIA = json.load(open(os.path.join(HERE, "trees_data", "trees_fia.json")))["strata"]
    return _FIA


def elev_band(elev_m):
    return "low" if elev_m < 305 else ("mid" if elev_m < 610 else "high")


def moisture_class(slope_deg, aspect_deg, tpi_m, stream_m):
    """xeric / mesic / hydric from terrain (approximation of FIA's PHYSCLCD)."""
    if stream_m is not None and stream_m < 40 and slope_deg < 12:
        return "hydric"
    sw = aspect_deg is not None and 157.5 <= aspect_deg <= 292.5      # south- to west-facing
    if tpi_m > 15 or (sw and slope_deg > 15 and tpi_m > -5):
        return "xeric"
    return "mesic"


def strata_weights(band, moist, grp, min_plots=12):
    f = fia()
    for k in (f"{band}/{moist}/{grp}", f"{band}/*/{grp}", f"*/{moist}/{grp}", f"*/*/{grp}"):
        s = f.get(k)
        if s and s["plots"] >= min_plots:
            return dict(s["w"])
    return {}


def softwood_share(land):
    return {EVERGREEN: 0.82, MIXED: 0.45, DECID: 0.07, WOODY_WET: 0.05}.get(land, 0.12)


def weights(land, elev_m, slope_deg, aspect_deg, tpi_m, stream_m, near_home, in_town=False, forest_edge=False):
    """Return {species_key: weight} (normalised) for one tree site."""
    moist = moisture_class(slope_deg, aspect_deg, tpi_m, stream_m)
    band = elev_band(elev_m)
    if near_home:
        w = dict(STREET_TOWN if in_town else YARD)
        if stream_m is not None and stream_m < 40:
            _mix(w, RIVER, 0.35)
        return _norm(w)
    if land == XMAS:
        return {"norway_spruce": 0.6, "white_pine": 0.4}
    if stream_m is not None and stream_m < 40 and slope_deg < 15:
        w = dict(RIVER)
        _mix(w, strata_weights(band, "hydric", "hard"), 0.3)
        return _norm(w)
    forest = land in (DECID, EVERGREEN, MIXED, WOODY_WET)
    if not forest and land not in DEVELOPED:
        w = dict(FIELD_EDGE)
        _mix(w, strata_weights(band, moist, "hard"), 0.3)
        return _norm(w)
    ss = softwood_share(land)
    w = {}
    _mix(w, strata_weights(band, moist, "hard"), 1 - ss)
    _mix(w, strata_weights(band, moist, "soft"), ss)
    if moist == "mesic" and tpi_m < -8:                        # coves: tulip poplar, sugar maple, beech, hemlock
        for k, f in (("tulip_poplar", 1.8), ("sugar_maple", 1.6), ("beech", 1.6), ("hemlock", 2.5)):
            if k in w:
                w[k] *= f
    if forest_edge:
        _mix(w, UNDERSTORY, 0.12)
    else:
        _mix(w, UNDERSTORY, 0.04)                               # FIA basal area under-counts small understory trees
    return _norm(w)


def pick(w, u):
    """Deterministic draw from weights with u in [0, 1)."""
    acc = 0.0
    items = sorted(w.items())
    for k, v in items:
        acc += v
        if u < acc:
            return k
    return items[-1][0]


def assign(rng_u, **site):
    return pick(weights(**site), rng_u)


def _mix(dst, src, f):
    t = sum(src.values()) or 1.0
    for k, v in src.items():
        dst[k] = dst.get(k, 0.0) + f * v / t


def _norm(w):
    t = sum(w.values()) or 1.0
    return {k: v / t for k, v in w.items() if v > 0}
