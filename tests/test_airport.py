"""Airport surfaces (build/airport.py): FAA marking geometry and the runway lining up with the plane spawn."""
import math
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "build"))
import airport as A  # noqa: E402
import common as C  # noqa: E402

FT = 0.3048


def point_in_mesh(m, e, n):
    v, idx = m["v"], m["i"]
    for k in range(0, len(idx), 3):
        (ax, ay), (bx, by), (cx, cy) = [(v[2 * q], v[2 * q + 1]) for q in idx[k:k + 3]]
        d1 = (e - bx) * (ay - by) - (ax - bx) * (n - by)
        d2 = (e - cx) * (by - cy) - (bx - cx) * (n - cy)
        d3 = (e - ax) * (cy - ay) - (cx - ax) * (n - ay)
        if not ((d1 < 0 or d2 < 0 or d3 < 0) and (d1 > 0 or d2 > 0 or d3 > 0)):
            return True
    return False


def mesh_area(m):
    v, idx, a = m["v"], m["i"], 0.0
    for k in range(0, len(idx), 3):
        (ax, ay), (bx, by), (cx, cy) = [(v[2 * q], v[2 * q + 1]) for q in idx[k:k + 3]]
        a += ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / 2
    return a


class Markings(unittest.TestCase):
    def test_designator_widths(self):
        """AC 150/5340-1M Fig. A-6: 20 ft numerals ("1" 7 ft), 15 ft apart, the pair centred, 60 ft tall."""
        for text, w in (("10", 42), ("28", 55)):
            x0, y0, x1, y1 = A.designator(text).bounds
            self.assertAlmostEqual(x1 - x0, w)
            self.assertAlmostEqual(x0, -w / 2)
            self.assertAlmostEqual(y1 - y0, 60)

    def test_centreline_pattern(self):
        """120/80 ft pattern; shortened stripes >= 80 ft and gaps >= 40 ft, only near the middle."""
        for L in (2570.3, 2600.0, 2520.0, 4000.0):
            s = A.centreline_stripes(L)
            self.assertAlmostEqual(s[-1][0] + s[-1][1], L, places=6)
            self.assertEqual(s[0], (0, 120))
            for (a, n), (b, _m) in zip(s, s[1:]):
                self.assertGreaterEqual(n, 80 - 1e-9)
                self.assertGreaterEqual(b - a - n, 40 - 1e-9)
            short = [i for i, (_a, n) in enumerate(s) if n < 120]
            if short:
                self.assertEqual(short, list(range(short[0], short[-1] + 1)))

    def test_middle_section_near_midpoint(self):
        s = A.centreline_stripes(2570.3, 1380.2)
        short = [(a, n) for a, n in s if n < 120]
        centre = (short[0][0] + short[-1][0] + short[-1][1]) / 2
        self.assertLess(abs(centre - 1380.2), 100)


@unittest.skipUnless(os.path.exists(os.path.join(C.DATA, "routes", "airport.json"))
                     and os.path.exists(os.path.join(C.DATA, "raw", "overpass-aeroway-place.json")), "no data dir")
class RunwayLinesUp(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = A.build(C.DATA)
        cls.site = cls.doc["sites"][0]

    def test_faa_dimensions(self):
        r = self.doc["runway"]
        self.assertEqual((r["length_ft"], r["width_ft"], r["surface"]), (3008, 75, "ASPH"))
        self.assertAlmostEqual(r["width_m"], 75 * FT, places=2)
        self.assertLess(abs(r["length_m"] - 3008 * FT), 0.01 * 3008 * FT)      # ENU frame within 1 %
        for k, off in r["faa_end_offset_from_osm_centreline_m"].items():
            self.assertLess(abs(off), 2.0, k)                                    # FAA ends on the OSM centreline
        self.assertAlmostEqual(mesh_area(self.site["parts"]["runway"]), r["length_m"] * r["width_m"], delta=1.0)

    def test_spawn_points_on_runway(self):
        """vehicles.js Plane.spawn: 60 m in from each OSM end along the centreline."""
        cl = self.doc["runway"]["centreline"]
        (we, wn), (ee, en) = cl["west_end"], cl["east_end"]
        L = math.dist((we, wn), (ee, en))
        ux, uy = (ee - we) / L, (en - wn) / L
        rw = self.site["parts"]["runway"]
        for (e0, n0), d in (((we, wn), 1), ((ee, en), -1)):
            e, n = e0 + d * ux * 60, n0 + d * uy * 60
            self.assertTrue(point_in_mesh(rw, e, n))
            # both edges of the pavement are ~11.4 m either side of the spawn line
            vx, vy = -uy, ux
            self.assertTrue(point_in_mesh(rw, e + vx * 11.0, n + vy * 11.0))
            self.assertTrue(point_in_mesh(rw, e - vx * 11.0, n - vy * 11.0))
            self.assertFalse(point_in_mesh(rw, e + vx * 11.8, n + vy * 11.8))
            self.assertFalse(point_in_mesh(rw, e - vx * 11.8, n - vy * 11.8))

    def test_centreline_paint_on_spawn_line(self):
        cl = self.doc["runway"]["centreline"]
        (we, wn), (ee, en) = cl["west_end"], cl["east_end"]
        L = math.dist((we, wn), (ee, en))
        ux, uy = (ee - we) / L, (en - wn) / L
        white = self.site["parts"]["white"]
        hits = sum(point_in_mesh(white, we + ux * a, wn + uy * a) for a in range(0, int(L), 5))
        self.assertGreater(hits, 50)            # ~half of the line is stripe (120 of every 200 ft)

    def test_parts_disjoint_paint_inside(self):
        p = self.site["parts"]
        self.assertGreater(len(p["taxi"]["i"]), 0)
        self.assertGreater(len(p["yellow"]["i"]), 0)
        v = p["yellow"]["v"]
        for k in range(0, len(v), 2 * 37):      # yellow lines lie on taxiway/apron pavement, never on the runway
            self.assertFalse(point_in_mesh(p["runway"], v[k], v[k + 1]))


if __name__ == "__main__":
    unittest.main()
