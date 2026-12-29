"""Unit tests for the 3D object builders (build/objects.py, build/roadattrs.py) and the built object tiles.

    python3 -m unittest discover -s tests -v     (needs numpy + shapely; built-tile checks skip without tiles)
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
import objects as O  # noqa: E402

try:
    import roadattrs as RA  # noqa: E402
except ImportError:        # shapely missing
    RA = None


class Orientation(unittest.TestCase):
    def test_bearing_cardinals(self):
        self.assertAlmostEqual(O.bearing(0, 0, 0, 10), 0.0)
        self.assertAlmostEqual(O.bearing(0, 0, 10, 0), 90.0)
        self.assertAlmostEqual(O.bearing(0, 0, 0, -10), 180.0)
        self.assertAlmostEqual(O.bearing(0, 0, -10, 0), 270.0)

    def test_right_of_travel(self):
        e, n = O.right_of(0)            # heading north: right is east
        self.assertAlmostEqual(e, 1.0)
        self.assertAlmostEqual(n, 0.0, places=9)
        e, n = O.right_of(90)           # heading east: right is south
        self.assertAlmostEqual(e, 0.0, places=9)
        self.assertAlmostEqual(n, -1.0)

    def test_axis_and_angle_differences(self):
        self.assertAlmostEqual(O.ang_diff(350, 10), 20)
        self.assertAlmostEqual(O.axis_diff(10, 190), 0)
        self.assertAlmostEqual(O.axis_diff(0, 100), 80)

    def test_bisector_is_perpendicular_to_a_straight_line(self):
        self.assertAlmostEqual(O.bisector(45, 45), 135)
        # a 90 degree corner (north then east): crossarm along the outer bisector 45 + 90
        self.assertAlmostEqual(O.bisector(0, 90), 135)

    def test_stop_sign_faces_approaching_traffic(self):
        """A stop sign on a way digitized south->north at its north end faces south (toward approaching cars) and
        stands on the drivers' right (east)."""

        class FakeOsm:
            pass
        osm = FakeOsm()
        osm.nodes = {1: (0.0, -50.0), 2: (0.0, 0.0), 3: (0.0, 50.0), 4: (50.0, 50.0), 5: (-50.0, 50.0)}
        # way 0 runs 1 -> 2 -> 3 (south to north); way 1 crosses at node 3 east-west (higher rank)
        osm.ways = [(10, {"highway": "residential"}, [1, 2, 3], [osm.nodes[1], osm.nodes[2], osm.nodes[3]]),
                    (11, {"highway": "primary"}, [5, 3, 4], [osm.nodes[5], osm.nodes[3], osm.nodes[4]])]
        osm.node_ways = {1: [(0, 0)], 2: [(0, 1)], 3: [(0, 2), (1, 1)], 4: [(1, 2)], 5: [(1, 0)]}
        osm.junction = {3}
        osm.rank = lambda wi: O.RANK[osm.ways[wi][1]["highway"]]
        osm.half_width = lambda wi: 3.3
        signs = O.sign_for_node(osm, 2)          # untagged direction: toward the nearest junction (node 3, north)
        self.assertEqual(len(signs), 1)
        e, n, face = signs[0]
        self.assertAlmostEqual(face, 180.0)
        self.assertGreater(e, 3.0)              # right-hand side of northbound traffic
        signs = O.sign_for_node(osm, 2, "backward")   # traffic heading south
        self.assertAlmostEqual(signs[0][2], 0.0)
        self.assertLess(signs[0][0], -3.0)
        # sign tagged on the junction node: only the lower-ranked residential approach gets one, facing south
        signs = O.sign_for_node(osm, 3)
        self.assertEqual(len(signs), 1)
        self.assertAlmostEqual(signs[0][2], 180.0)


class Heights(unittest.TestCase):
    def test_town_pole_embedment(self):
        # 40 ft pole: 12.19 m long, buried 10 % + 0.6 m -> about 10.4 m (34 ft) above ground
        self.assertAlmostEqual(O.pole_height_from_length(40), 10.37, places=2)

    def test_tower_defaults_by_voltage(self):
        self.assertEqual(O.tower_default_height(500000), 42.0)
        self.assertEqual(O.tower_default_height(138000), 25.0)
        self.assertEqual(O.tower_default_height(34500), 15.0)
        self.assertEqual(O.parse_volts("500000;138000"), 500000)
        self.assertEqual(O.parse_volts(None), 0)


class SignalTiming(unittest.TestCase):
    def test_guessed_cycle_never_greens_both_groups(self):
        for t10 in range(0, 900):
            t = t10 / 10
            a, b = O.cycle_phase(t, 0), O.cycle_phase(t, 1)
            self.assertFalse(a != "r" and b != "r", f"conflict at {t}: {a} {b}")
        self.assertEqual(O.cycle_phase(10, 0), "g")
        self.assertEqual(O.cycle_phase(52, 0), "y")
        self.assertEqual(O.cycle_phase(60, 1), "g")
        self.assertEqual(O.cycle_phase(86, 1), "y")


@unittest.skipIf(RA is None, "shapely not installed")
class RoadAttributes(unittest.TestCase):
    def test_precedence(self):
        m = {"vsp": ({"mph": 45}, 1), "twn": ({"mph": 25}, 1), "osm": ({"mph": 35, "ow": 1, "ln": 2}, -1),
             "vln": ({"ln": 4, "dv": 1}, 1)}
        a = RA.attributes(m, 30)
        self.assertEqual((a["mph"], a["ms"]), (45, "V"))
        self.assertEqual(a["ow"], -1)            # OSM one-way digitized against the county line
        self.assertEqual((a["ln"], a["dv"]), (4, 1))
        a = RA.attributes({"osm": ({"mph": 35}, 1)}, None)
        self.assertEqual((a["mph"], a["ms"]), (35, "O"))
        a = RA.attributes({"twn": ({"mph": 25}, 1)}, 35)
        self.assertEqual((a["mph"], a["ms"]), (25, "T"))
        a = RA.attributes({}, 35)
        self.assertEqual((a["mph"], a["ms"]), (35, "C"))

    def test_maxspeed_parsing(self):
        self.assertEqual(RA._mph("35 mph"), 35)
        self.assertEqual(RA._mph("25"), 25)
        self.assertIsNone(RA._mph("signals"))


OBJ_TILES = os.path.join(C.TILES, "furn")


@unittest.skipUnless(os.path.isdir(OBJ_TILES), "object tiles not built")
class BuiltObjectTiles(unittest.TestCase):
    def test_records_well_formed_and_inside_their_tile(self):
        n = 0
        for layer, z in (("furn", 15), ("furn", 13), ("tall", 13), ("tall", 11)):
            for p in glob.glob(os.path.join(C.TILES, layer, str(z), "*", "*.json")):
                d = json.load(open(p))
                e0, n0, e1, n1 = C.local_box(z, d["x"], d["y"])
                for o in d.get("o", []):
                    typ, e, nn, gz, hdg, hdm, conf, src, _ex = o
                    self.assertTrue(e0 - 0.2 <= e <= e1 + 0.2 and n0 - 0.2 <= nn <= n1 + 0.2, (p, o[:3]))
                    self.assertIn(conf, (0, 1, 2))
                    self.assertTrue(0 <= src < len(O.SRC_IDS))
                    self.assertTrue(0 <= hdg < 360)
                    self.assertTrue(0 <= hdm < 3500, o)        # heights under 350 m
                    self.assertTrue(-500 < gz < 15000, o)       # ground in decimetres, plausible for the county
                    n += 1
        self.assertGreater(n, 1000)

    def test_far_zooms_are_thinned(self):
        far = [o[0] for p in glob.glob(os.path.join(C.TILES, "furn", "13", "*", "*.json")) for o in json.load(open(p)).get("o", [])]
        self.assertTrue(far and set(far) <= {"sigx", "rxx", "sub"}, set(far))
        for p in glob.glob(os.path.join(C.TILES, "tall", "11", "*", "*.json")):
            d = json.load(open(p))
            self.assertTrue(all(o[0] == "mast" for o in d.get("o", [])))
            self.assertTrue(all(s[6] == 1 and s[8] == "T" for s in d.get("s", [])))

    def test_license_gate_keeps_held_sources_out(self):
        held = {O.SRC[d] for d in O.HELD_SOURCES if d in O.SRC}
        for p in glob.glob(os.path.join(C.TILES, "*", "*", "*", "*.json")):
            if "/furn/" in p or "/tall/" in p or "/wire/" in p:
                d = json.load(open(p))
                for o in d.get("o", []):
                    self.assertNotIn(o[7], held, (p, o[:2]))
                for s in d.get("s", []):
                    self.assertNotIn(s[10], held, (p, s[:2]))

    def test_tile_sizes_bounded(self):
        for layer in ("furn", "wire", "tall"):
            for p in glob.glob(os.path.join(C.TILES, layer, "*", "*", "*.json")):
                self.assertLess(os.path.getsize(p), 200_000, p)

    def test_spans_short_and_sagging(self):
        for p in glob.glob(os.path.join(C.TILES, "wire", "15", "*", "*.json")):
            for s in json.load(open(p)).get("s", []):
                L = math.hypot(s[3] - s[0], s[4] - s[1])
                self.assertLess(L, 901)
                self.assertTrue(0 < s[7] <= 0.05)
                self.assertTrue(2 < s[2] < 30 and 2 < s[5] < 30, s)


if __name__ == "__main__":
    unittest.main()
