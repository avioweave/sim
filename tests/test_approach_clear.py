"""Runway approach surfaces for the flora build (build/aeroway_clear.py approach_*, build/approach_clear.py).

    .venv/bin/python -m unittest tests.test_approach_clear
"""
import math
import os
import subprocess
import sys
import json
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "build"))

try:
    import numpy as np
    import shapely  # noqa: F401  (aeroway_clear's runway zones; airport.py imports it)
    HAVE = True
except ImportError:          # system python has no shapely; run with .venv/bin/python
    HAVE = False

FT = 0.3048


def ident(xs, ys):
    return list(xs), list(ys)


@unittest.skipUnless(HAVE, "needs numpy + shapely")
class Surface(unittest.TestCase):
    """A synthetic east-west runway: end "A" at x = 0 (approach from the west), end "B" at x = 1000."""

    def setUp(self):
        import aeroway_clear as A
        self.A = A
        rwy = {"ends": {"A": {"lon": 0.0, "lat": 0.0, "elev_ft": 100 / FT},
                        "B": {"lon": 1000.0, "lat": 0.0, "elev_ft": 100 / FT}}}
        self.s = A.approach_surfaces(ident, rwy)

    def ceil(self, x, y, feather=True):
        return float(self.A.approach_ceiling(self.s, [x], [y], feather=feather)[0][0])

    def test_table_3_2_surface_2_values(self):
        self.assertEqual(self.A.APPROACH_SURFACE, {"source": "FAA AC 150/5300-13B Chg 1, Table 3-2, Surface 2",
                                                   "a_ft": 250.0, "b_ft": 700.0, "c_ft": 2250.0, "d_ft": 2750.0,
                                                   "slope": 20.0})

    def test_outward_direction_and_slope(self):
        a = self.s[0]
        self.assertEqual(a["runway"], "A")
        self.assertAlmostEqual(a["ux"], -1.0)
        self.assertAlmostEqual(self.ceil(-0.001, 0), 100.0, places=2)        # starts at the threshold elevation
        self.assertAlmostEqual(self.ceil(-200, 0), 110.0, places=6)          # 20:1
        self.assertAlmostEqual(self.ceil(1400, 0), 120.0, places=6)          # other end, 400 m out
        self.assertTrue(math.isinf(self.ceil(500, 0)))                       # over the runway: not this rule

    def test_width_flare_and_length(self):
        A = self.A.APPROACH_SURFACE
        a, b, c, d = (A[k] * FT for k in ("a_ft", "b_ft", "c_ft", "d_ft"))
        self.assertFalse(math.isinf(self.ceil(-1, a / 2 - 0.5, feather=False)))
        self.assertTrue(math.isinf(self.ceil(-1, a / 2 + 0.5, feather=False)))
        self.assertFalse(math.isinf(self.ceil(-c, b / 2 - 0.5, feather=False)))
        self.assertTrue(math.isinf(self.ceil(-c / 2, b / 2 - 0.5, feather=False)))   # still flaring there
        self.assertFalse(math.isinf(self.ceil(-(c + d) + 1, b / 2 - 0.5, feather=False)))
        self.assertTrue(math.isinf(self.ceil(-(c + d) - 1, 0, feather=False)))

    def test_feather_rises_7_to_1(self):
        hw = self.A.APPROACH_SURFACE["b_ft"] * FT / 2
        x = -900.0
        z = self.ceil(x, 0)
        self.assertAlmostEqual(self.ceil(x, hw + 14), z + 2.0, places=6)
        self.assertTrue(math.isinf(self.ceil(x, hw + self.A.FEATHER_M + 1)))

    def test_filter_cuts_caps_and_keeps(self):
        """Records in a fake tile: positions mapped straight to metres by the projection stub."""
        A = self.A
        REC = A.flora_dtype()
        rec = np.zeros(4, REC)
        rec["g"] = 1000               # ground 100 m = threshold elevation
        rec["h4"] = [4 * 20, 4 * 20, 4 * 4, 4 * 30]
        rec["cr"] = 60
        xs = [-100.0, -500.0, -100.0, -2000.0]   # ceilings above ground: 5, 25, 5, 100 m
        proj = lambda lng, lat: (np.array(xs), np.zeros(4))                  # noqa: E731
        out, st = A.approach_filter(rec, 0, 0, self.s, proj)
        # 20 m tree under a 5 m ceiling: cut; 20 m under 25: kept; 4 m under 5: kept; 30 m under 100: kept
        self.assertEqual(len(out), 3)
        self.assertEqual(st["removed"]["A"], 1)
        rec2 = rec.copy()
        rec2["h4"] = [4 * 6, 4 * 30, 4 * 4, 4 * 30]
        out2, st2 = A.approach_filter(rec2, 0, 0, self.s, proj)
        # 6 m under 5 m: topping leaves 5 m < CAP_MIN_M -> cut; 30 m under 25 m: topped to 25 m (83 %)
        self.assertEqual(st2["removed"]["A"], 1)
        self.assertEqual(st2["capped"]["A"], 1)
        self.assertEqual(int(out2["h4"][0]), 4 * 25)
        self.assertLessEqual(int(out2["cr"][0]), 25 * 0.6 * 10)


@unittest.skipUnless(HAVE, "needs numpy + shapely")
class FrrThresholds(unittest.TestCase):
    def test_uses_nasr_ends(self):
        import aeroway_clear as A
        from airport import FAA_RWY
        from pyproj import Transformer
        inv = Transformer.from_crs("EPSG:4326", "EPSG:5070", always_xy=True)
        s = A.approach_surfaces(inv.transform)
        self.assertEqual([e["runway"] for e in s], ["10", "28"])
        self.assertAlmostEqual(s[0]["elev_m"], 693.0 * FT)
        self.assertAlmostEqual(s[1]["elev_m"], 703.5 * FT)
        self.assertEqual(FAA_RWY["ends"]["10"]["elev_ft"], 693.0)
        # runway 10's approach comes from the west (outward vector points west), runway 28's from the east
        self.assertLess(s[0]["ux"], -0.9)
        self.assertGreater(s[1]["ux"], 0.9)


STATIC = os.path.expanduser(os.environ.get("COUNTY_SIM_STATIC", "data-static"))


@unittest.skipUnless(HAVE, "needs numpy + shapely")
class StaticTilesClear(unittest.TestCase):
    """The static demo's flora (this branch's tile version) has no tree or gap filler above either approach surface."""

    def test_zero_penetrations(self):
        import common as C
        flora = os.path.join(STATIC, "data", "tiles", C.TILES_VERSION, "flora")
        if not os.path.isdir(flora):
            self.skipTest("no static flora for " + C.TILES_VERSION)
        out = subprocess.run([sys.executable, os.path.join(HERE, "..", "build", "approach_clear.py"), flora, "--count"],
                             capture_output=True, text=True, check=True).stdout
        rep = json.loads(out)
        for k in ("penetrating_core", "penetrating_feathered", "fillers_penetrating_core"):
            self.assertEqual(rep[k], {"10": 0, "28": 0}, k)
        self.assertGreater(sum(rep["trees_under_surfaces"].values()), 500)     # the woods below the slope stay


if __name__ == "__main__":
    unittest.main()
