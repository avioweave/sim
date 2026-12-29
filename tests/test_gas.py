"""Gas-station canopies for the night look (build/gas_canopies.py -> web/js/gasdata.js).

    python3 -m unittest tests.test_gas -v
"""
import math
import os
import re
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "build"))

import common as C  # noqa: E402
import gas_canopies as G  # noqa: E402

try:
    import shapely  # noqa: F401
    HAVE_SHAPELY = True
except ImportError:
    HAVE_SHAPELY = False


def way(i, pts, **tags):
    geom = [{"lat": C.from_enu(e, n)[0], "lon": C.from_enu(e, n)[1]} for e, n in pts]
    return {"type": "way", "id": i, "geometry": geom + geom[:1], "tags": tags}


def rect(ce, cn, L, W, yaw):
    a = math.radians(yaw)
    ax, an, bx, bn = math.sin(a), math.cos(a), math.cos(a), -math.sin(a)
    return [(ce + sx * ax * L / 2 + sy * bx * W / 2, cn + sx * an * L / 2 + sy * bn * W / 2)
            for sx, sy in ((1, 1), (1, -1), (-1, -1), (-1, 1))]


class Canopies(unittest.TestCase):
    def test_obb_recovers_box(self):
        e, n, L, W, yaw = G.obb(rect(100, 50, 30, 10, 35))
        self.assertAlmostEqual(e, 100, places=3); self.assertAlmostEqual(n, 50, places=3)
        self.assertAlmostEqual(L, 30, places=3); self.assertAlmostEqual(W, 10, places=3)
        self.assertAlmostEqual(yaw, 35, places=3)

    def test_mapped_roof_and_inferred_node_and_dedupe(self):
        enu = C.from_enu
        els = [
            way(1, rect(0, 0, 24, 12, 90), amenity="fuel", building="roof", brand="Shell"),
            {"type": "node", "id": 2, "lat": enu(5, 3)[0], "lon": enu(5, 3)[1], "tags": {"amenity": "fuel", "name": "Shell"}},
            {"type": "node", "id": 3, "lat": enu(800, 0)[0], "lon": enu(800, 0)[1], "tags": {"amenity": "fuel"}},
            way(4, [(780, -50), (820, -50)], highway="primary"),
        ]
        els[3]["geometry"] = els[3]["geometry"][:2]     # an open line, not a ring
        recs = G.build(els)
        self.assertEqual(len(recs), 2)                       # node 2 is the same station as roof 1
        m = [r for r in recs if r[7] == "w1"][0]
        self.assertEqual(m[5], 0); self.assertAlmostEqual(m[2], 24, places=0); self.assertAlmostEqual(m[3], 12, places=0)
        inf = [r for r in recs if r[7] == "n3"][0]
        self.assertEqual(inf[5], 2); self.assertEqual((inf[2], inf[3]), (G.INFER_L, G.INFER_W))
        self.assertAlmostEqual(inf[4], 90, places=0)          # parallel to the east-west road

    def test_generated_file_shape(self):
        src = open(os.path.join(ROOT, "web", "js", "gasdata.js")).read()
        self.assertIn("ODbL", src)
        rows = re.findall(r"^  \[(.*)\],?$", src, re.M)
        self.assertGreater(len(rows), 20)
        for r in rows:
            parts = r.split(",")
            self.assertIn(parts[5].strip(), ("0", "2"))


def sq(e, n, w, h=None):
    h = h or w
    return [e, n, e + w, n, e + w, n + h, e, n + h]


@unittest.skipUnless(HAVE_SHAPELY, "needs shapely (.venv/bin/python)")
class FootprintSelection(unittest.TestCase):
    """build/gas_canopies.py match(): which bld footprints become the canopy, and the store is never hit."""

    def run_match(self, recs, bld, signs=None, outlines=None):
        s = {"store": [], "roof": [], "shop": [], "ovroof": [], "roads": []}
        s.update(signs or {})
        return G.match(recs, outlines or {}, bld, s)

    def test_footprint_under_guessed_box_becomes_the_canopy(self):
        rec = [10, 6, 20, 12, 90, 2, "X", "n1"]                 # box 0..20 x 0..12
        bld = [("k", 0, [100, 6.5, 1, sq(2, 1, 15, 10)]), ("k", 1, [100, 6, 1, sq(40, 0, 15)])]
        specs, rep = self.run_match([rec], bld)
        sp = specs["n1"]
        self.assertEqual(sp["how"], "footprint")
        self.assertEqual(sp["hide"], [G.fingerprint(sq(2, 1, 15, 10))])
        flat, base, top, bot, real, posts = sp["c"][0]
        self.assertEqual(flat, sq(2, 1, 15, 10)); self.assertEqual((base, top, bot, real), (100, 5.9, 5.0, 0))

    def test_store_is_never_hit_and_the_box_slides_off_it(self):
        rec = [10, 6, 20, 12, 90, 2, "X", "w1"]
        bld = [("k", 0, [100, 6.5, 1, sq(2, 1, 15, 10)])]
        signs = {"store": [(9, 6, "osm w1 fuel")], "roads": [[(-50, 40), (60, 40)]]}
        specs, rep = self.run_match([rec], bld, signs)
        self.assertNotIn("w1", specs)
        self.assertTrue(any(r["act"] == "kept" and "store" in r["why"] for r in rep))
        self.assertTrue(any(r["act"] == "moved" for r in rep))
        self.assertGreater(rec[1], 6)                            # towards the road to the north

    def test_store_sized_or_kiosk_sized_unconfirmed_footprints_are_kept(self):
        rec = [10, 6, 20, 12, 90, 2, "X", "n2"]
        for flat in (sq(-5, -6, 25, 20), sq(8, 4, 4)):          # 500 m2 (store-sized) and 16 m2 (kiosk)
            specs, rep = self.run_match([list(rec)], [("k", 0, [100, 6.5, 1, flat])])
            self.assertNotIn("n2", specs)
            self.assertTrue(any(r["act"] == "kept" for r in rep))

    def test_merged_store_and_canopy_footprint_is_cut_along_the_mapped_roof(self):
        roof = [(20, 0), (40, 0), (40, 12), (20, 12)]
        rec = [30, 6, 20, 12, 90, 0, "X", "w5"]
        merged = sq(0, 0, 40, 12)                                # store 0..18 + canopy 20..40, traced as one
        signs = {"store": [(8, 6, "osm w6 convenience")], "roof": [(30, 6)]}
        specs, rep = self.run_match([rec], [("k", 0, [100, 6, 1, merged])], signs,
                                    {"w5": (roof, {"height": "4.8", "min_height": "4.2"})})
        sp = specs["w5"]
        self.assertEqual(sp["how"], "osm-roof"); self.assertEqual(sp["hide"], [])
        fpr, rings = sp["cut"][0]
        self.assertEqual(fpr, G.fingerprint(merged))
        from shapely.geometry import Polygon
        left = Polygon(list(zip(rings[0][0::2], rings[0][1::2])))
        self.assertAlmostEqual(left.area, 19.5 * 12, delta=3)   # the store part, 0.5 m clear of the roof
        self.assertTrue(left.contains(Polygon([(1, 1), (17, 1), (17, 11), (1, 11)])))
        flat, base, top, bot, real, posts = sp["c"][0]
        self.assertEqual((top, bot, real), (4.8, 4.2, 1))      # OSM height and min_height kept

    def test_real_height_keeps_top_and_raises_bottom(self):
        rec = [10, 6, 20, 12, 90, 0, "X", "w7"]
        roof = [(0, 0), (20, 0), (20, 12), (0, 12)]
        for est, h, want in ((3, 4.6, (4.6, 4.1, 1)), (0, 7.2, (7.2, 5.0, 1)), (1, 6.5, (5.9, 5.0, 0)), (2, 3.6, (5.9, 5.0, 0))):
            specs, _ = self.run_match([list(rec)], [("k", 0, [100, h, est, sq(0.5, 0.5, 19, 11)])], {"roof": [(10, 6)]},
                                      {"w7": (roof, {})})
            self.assertEqual(tuple(specs["w7"]["c"][0][2:5]), want, (est, h))


if __name__ == "__main__":
    unittest.main()
