"""Bridge decks (build/bridges.py).

    python3 -m unittest tests.test_bridges_markers -v
Built-tile checks run when COUNTY_SIM_DATA has brg tiles of the current version.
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


def jload(p):
    with open(p) as fh:
        return json.load(fh)


def tiles(layer):
    return glob.glob(os.path.join(C.TILES, layer, "*", "*", "*.json"))


class BuiltBridges(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fs = tiles("brg")
        if not fs:
            raise unittest.SkipTest("no brg tiles in COUNTY_SIM_DATA")
        cls.b = [b for f in fs for b in jload(f)["bridges"]]

    def test_records(self):
        self.assertGreater(len(self.b), 50)
        for b in self.b:
            self.assertIn(b["src"], ("osm", "nbi", "fra", "inferred"))
            self.assertEqual(len(b["c"]) // 2, len(b["h"]))
            self.assertEqual(len(b["h"]), len(b["d"]))
            if b["span"] > 30:
                self.assertTrue(b["piers"], "spans over 30 m have piers")
            deck = [h for h, d in zip(b["h"], b["d"]) if d]
            if deck:
                self.assertLess(max(deck) - min(deck), 0.01, "deck proper is level")

    def test_ramps_gentle(self):
        for b in self.b:
            c, h = b["c"], b["h"]
            for i in range(len(h) - 1):
                L = math.hypot(c[2 * i + 2] - c[2 * i], c[2 * i + 3] - c[2 * i + 1])
                if L > 1 and not (b["d"][i] and b["d"][i + 1]):
                    # ramp grade target 5 %; ground itself can be steeper where the ramp meets it
                    self.assertLess(abs(h[i + 1] - h[i]) / L, 0.6)

    def test_inferred_exist_and_count(self):
        inf = [b for b in self.b if b["src"] == "inferred"]
        self.assertGreater(len(inf), 0)


if __name__ == "__main__":
    unittest.main()
