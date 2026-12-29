"""Aviation markers on transmission spans (build/markers.py).

    python3 -m unittest tests.test_bridges_markers -v
Built-tile checks run when COUNTY_SIM_DATA has tall tiles of the current version.
"""
import glob
import json
import math
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "build"))

import common as C  # noqa: E402
import markers as MK  # noqa: E402


class MarkerRules(unittest.TestCase):
    def test_plan_sizes(self):
        self.assertEqual(MK.plan(600), (36, 9))       # 36 in, <= 61 m apart
        self.assertEqual(MK.plan(200), (20, 4))       # 20 in, <= 45 m
        self.assertEqual(MK.plan(60), (12, 1))
        self.assertEqual(MK.plan(5), (12, 1))

    def test_geometry(self):
        self.assertAlmostEqual(MK.seg_dist((5, 5), (0, 0), (10, 0)), 5)
        self.assertEqual(MK.seg_seg_dist((0, -5), (0, 5), (-5, 0), (5, 0)), 0.0)
        self.assertAlmostEqual(MK.seg_seg_dist((0, 0), (10, 0), (0, 3), (10, 3)), 3)


def jload(p):
    with open(p) as fh:
        return json.load(fh)


def tiles(layer):
    return glob.glob(os.path.join(C.TILES, layer, "*", "*", "*.json"))


class BuiltMarkers(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fs = [f for f in tiles("tall") if "/13/" in f]
        if not fs:
            raise unittest.SkipTest("no tall tiles")
        cls.s = [s for f in fs for s in jload(f).get("s", []) if len(s) > 14]
        if not cls.s:
            raise unittest.SkipTest("tall tiles built without markers")

    def test_sources(self):
        srcs = {s[14]["src"] for s in self.s}
        self.assertIn("faa-dof", srcs)
        for s in self.s:
            m = s[14]
            self.assertIn(m["in"], (12, 20, 36))
            self.assertGreaterEqual(m["n"], 1)
            if m["src"] == "faa-dof":
                self.assertTrue(m["oas"].startswith("51-"))
                self.assertEqual(m["lit"], 0)          # DOF lighting codes here are N / U
            else:
                self.assertEqual(m["lit"], 1)


if __name__ == "__main__":
    unittest.main()
