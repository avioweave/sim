"""Grade separations (build/crossings.py, build/gradesep.py, build/terrain_cuts.py).

    .venv/bin/python -m unittest tests.test_gradesep -v
Pure checks need numpy + shapely (the build venv); built-tile checks run when COUNTY_SIM_DATA has brg tiles with
grade separations for the current TILES_VERSION.
"""
import glob
import json
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "build"))

import common as C  # noqa: E402

try:
    import numpy as np
    import shapely  # noqa: F401
    HAVE = True
except ImportError:
    HAVE = False


@unittest.skipUnless(HAVE, "numpy / shapely not installed (use the build venv)")
class Pure(unittest.TestCase):
    def test_names(self):
        import crossings as X
        self.assertEqual(X.norm_name("HAPPY CREEK RD (RT 624)"), "HAPPY CREEK RT 624")
        self.assertIn("HAPPY CREEK", X.norm_name("Happy Creek Road"))
        self.assertEqual(X.route_nums("ROUTES 522 & 340"), {"522"} | set())
        self.assertEqual(X.route_nums("I-66 EBL"), {"66"})
        self.assertEqual(X.route_nums("MANASSAS RUN & RTE. 647"), {"647"})

    def test_clearance_rules(self):
        import gradesep as G
        self.assertTrue(G.is_interstate("INTERSTATE 66 EB"))
        self.assertFalse(G.is_interstate("INDIAN HOLLOW RD"))
        self.assertEqual(G.lower_half_width({"kind": "rail"}), 3.5)
        self.assertGreater(G.lower_half_width({"kind": "road", "speed": 55}), G.lower_half_width({"kind": "road", "speed": 25}))
        self.assertGreaterEqual(G.RAIL_CLR, 6.7)          # 22-23 ft over track
        self.assertGreaterEqual(G.UNDER_RAIL_CLR, 4.27)   # 14 ft under a railroad bridge

    def test_deck_at(self):
        import gradesep as G
        d = {"c": [0, 0, 10, 0, 20, 0], "h": [100, 104, 104], "d": [0, 1, 1], "w": 8}
        h, on, k, dist, dirv = G.deck_at(d, 15, 1)
        self.assertAlmostEqual(h, 104)
        self.assertTrue(on)
        self.assertIsNone(G.deck_at(d, 15, 20))
        h, on, *_ = G.deck_at(d, 5, 0)
        self.assertAlmostEqual(h, 102)
        self.assertFalse(on)

    def test_carve_lowers_only_and_caps_depth(self):
        import terrain_cuts as TC
        E, N = np.meshgrid(np.arange(-40, 41, 4.0), np.arange(-40, 41, 4.0))
        h = np.full(E.shape, 100.0)
        h[0, 0] = 90.0                      # already below the cut: untouched
        cut = {"c": [-40, 0, 40, 0], "h": [97, 97], "hw": 4.0, "depth": 3.0}
        out = TC.carve(h, E, N, cut, 4.0)
        self.assertAlmostEqual(float(out[10, 10]), 97.0)        # on the centreline
        self.assertEqual(float(out[0, 0]), 90.0)
        self.assertTrue((out <= h + 1e-9).all())
        self.assertGreaterEqual(float((h - out).min()), 0.0)
        self.assertLessEqual(float((h - out).max()), 3.5 + 1e-9)
        self.assertEqual(float(out[0, 10]), 100.0)                # 40 m off: natural ground


class BuiltGradeSeparations(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fs = glob.glob(os.path.join(C.TILES, "brg", "*", "*", "*.json"))
        docs = [json.load(open(f)) for f in fs]
        cls.decks = [b for d in docs for b in d["bridges"]]
        cls.gs = [(b, g) for b in cls.decks for g in b.get("gs", [])]
        cls.cuts = [c for d in docs for c in d.get("cuts", [])]
        if not cls.gs:
            raise unittest.SkipTest("no grade separations in COUNTY_SIM_DATA brg tiles")

    def test_counts(self):
        self.assertGreaterEqual(len(self.gs), 30)
        kinds = {(b["k"], g["lk"]) for b, g in self.gs}
        self.assertTrue({("road", "road"), ("road", "rail"), ("rail", "road")} <= kinds, kinds)

    def test_clearance(self):
        import gradesep as G
        for b, g in self.gs:
            need = G.RAIL_CLR if g["lk"] == "rail" else G.UNDER_RAIL_CLR if b["k"] == "rail" else G.ROAD_CLR
            self.assertGreaterEqual(g["clr"], need - 0.05, (b["name"], g))

    def test_guessed_geometry_is_labelled(self):
        for b, g in self.gs:
            if g["raise"] > 0.05 or g["cut"] > 0.05:
                self.assertEqual(b.get("inferred_geom"), 1, b["name"])

    def test_cuts_lower_the_terrain(self):
        import terrain as T
        self.assertGreater(len(self.cuts), 5)
        for cu in self.cuts:
            k = len(cu["h"]) // 2
            e, n = cu["c"][2 * k], cu["c"][2 * k + 1]
            lat, lng = C.from_enu(e, n)
            x, y = C.latlng_to_tile(lat, lng, 16)
            p = os.path.join(C.TILES, "terrain", "16", str(x), f"{y}.bin")
            if not os.path.exists(p):
                continue
            h = T.decode(open(p, "rb").read())
            s, w, nn, ee = C.bounds(16, x, y)
            i = round((lng - w) / (ee - w) * (C.GRID - 1))
            j = round((nn - lat) / (nn - s) * (C.GRID - 1))
            self.assertLessEqual(float(h[j, i]), cu["h"][k] + 0.6, (cu["name"], float(h[j, i]), cu["h"][k]))


if __name__ == "__main__":
    unittest.main()
